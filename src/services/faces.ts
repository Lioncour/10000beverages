import { generateRandomName } from '../utils/names';
import { fetchImageContentAsBase64 } from './auth';

interface FaceData {
  id: string;  // Unique identifier for the face
  imageUrls: string[];  // URLs of images containing this face
  thumbnailUrl: string;  // Representative image for this face
  count: number;  // Number of appearances
  name: string;  // Add this
  boundingBox?: {  // Add this
    x: number;
    y: number;
    width: number;
    height: number;
  };
}

const VISION_API_KEY = import.meta.env.VITE_GOOGLE_VISION_API_KEY;
const VISION_API_URL = `https://vision.googleapis.com/v1/images:annotate?key=${VISION_API_KEY}`;

interface BoundingBox { x1: number; y1: number; x2: number; y2: number; }
interface FaceInfo { faceId: string; boundingBox: BoundingBox; boundingPoly?: google.cloud.vision.v1.IVertex[]; }
interface ImageAnalysis { imageId: string; imageUrl: string; faces: FaceInfo[]; width?: number; height?: number; }
interface InputImage { id: string; url: string; name: string; date: string; number: number; }

export async function detectFaces(imageBase64: string): Promise<google.cloud.vision.v1.IAnnotateImageResponse | null> {
  if (!VISION_API_KEY) {
    console.error("Missing VITE_GOOGLE_VISION_API_KEY");
    throw new Error("Missing Vision API Key");
  }
  if (!imageBase64) {
    console.warn("detectFaces called with empty imageBase64");
    return null; // Return null or empty response if no content
  }

  try {
    const requestBody: google.cloud.vision.v1.IBatchAnnotateImagesRequest = {
      requests: [
        {
          image: {
            content: imageBase64,
          },
          features: [
            {
              type: 'FACE_DETECTION',
              maxResults: 15,
            },
            {
              type: 'IMAGE_PROPERTIES'
            }
          ],
        },
      ],
    };

    const response = await fetch(VISION_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', },
      body: JSON.stringify(requestBody),
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error(`Vision API Error (${response.status}): ${errorText}`);
      throw new Error(`Vision API request failed: ${response.status}`);
    }
    const data: google.cloud.vision.v1.IBatchAnnotateImagesResponse = await response.json();
    return data.responses?.[0] ?? null;
  } catch (error) {
    console.error('Error calling or processing Vision API request:', error);
    return null;
  }
}

export async function processFaces(images: Array<{ url: string; id: string }>): Promise<FaceData[]> {
  const faceMap = new Map<string, FaceData>();
  
  console.log('Starting face detection for', images.length, 'images');
  
  for (const image of images) {
    try {
      console.log('Processing image for faces:', image.url);
      const faces = await detectFaces(image.url);
      
      if (faces?.responses?.[0]?.faceAnnotations) {
        const numFaces = faces.responses[0].faceAnnotations.length;
        console.log(`Found ${numFaces} faces in image:`, image.url);
        
        faces.responses[0].faceAnnotations.forEach((face: any) => {
          const faceId = generateFaceId(face);
          
          if (faceMap.has(faceId)) {
            const data = faceMap.get(faceId)!;
            if (!data.imageUrls.includes(image.url)) {
              data.imageUrls.push(image.url);
              data.count++;
              console.log(`Updated count for face ${data.name} to ${data.count}`);
            }
          } else {
            const thumbnailUrl = face.boundingPoly ? 
              createFaceThumbnailUrl(image.url, face.boundingPoly.vertices) :
              image.url;
            
            const newFace = {
              id: faceId,
              imageUrls: [image.url],
              thumbnailUrl,
              count: 1,
              name: generateRandomName()
            };
            faceMap.set(faceId, newFace);
            console.log(`Added new face ${newFace.name}`);
          }
        });
      } else {
        console.log('No faces found in image:', image.url);
      }
    } catch (error) {
      console.error('Error processing image:', image.url, error);
    }
  }
  
  const results = Array.from(faceMap.values());
  console.log('Face detection summary:', results);
  return results;
}

function generateFaceId(face: google.cloud.vision.v1.IFaceAnnotation): string {
  try {
    const keyPoints = ['LEFT_EYE', 'RIGHT_EYE', 'NOSE_TIP', 'MOUTH_CENTER'];
    const landmarks = (face.landmarks || [])
      .filter((l) => l.type && keyPoints.includes(l.type))
      .map((l) => {
        // Using rounded pixel values for ID - might be sensitive to scale/distance
        const x = l.position?.x?.toFixed(1) ?? '0.0'; // Reduce precision slightly?
        const y = l.position?.y?.toFixed(1) ?? '0.0';
        // const z = l.position?.z?.toFixed(1) ?? '0.0'; // Z might add too much variance
        return `${l.type}:${x},${y}`;
      });

    const angles = [
      `pan:${face.panAngle?.toFixed(1)}`, // Reduce precision slightly?
      `tilt:${face.tiltAngle?.toFixed(1)}`,
      `roll:${face.rollAngle?.toFixed(1)}`
    ];

    const idString = [...landmarks, ...angles].sort().join('|');

    // Fallback if no landmarks/angles
    return idString || `face_nolmk_${Math.random()}`;
  } catch (error) {
    console.error('Error generating face ID:', error, face);
    return `face_error_${Math.random()}`;
  }
}

function createFaceThumbnailUrl(imageUrl: string, vertices: any[]): string {
  // Use the same thumbnail format as the main images
  const fileId = imageUrl.split('id=')[1]?.split('&')[0];
  if (!fileId) return imageUrl;
  
  return `https://drive.google.com/thumbnail?id=${fileId}&sz=w800`;
}

/**
 * Fetches image content for multiple images and performs face detection
 * with controlled concurrency.
 */
export async function getImageAnalyses(images: InputImage[]): Promise<ImageAnalysis[]> {
    console.log(`Starting getImageAnalyses for ${images.length} images with controlled concurrency.`);
    const allAnalyses: ImageAnalysis[] = [];
    // --- Define Concurrency Limit ---
    const CONCURRENCY_LIMIT = 5; // Process 5 images at a time (adjust as needed)

    for (let i = 0; i < images.length; i += CONCURRENCY_LIMIT) {
        const batch = images.slice(i, i + CONCURRENCY_LIMIT); // Get the current batch
        console.log(`Processing batch ${i / CONCURRENCY_LIMIT + 1}: Images ${i + 1} to ${i + batch.length}`);

        const batchPromises = batch.map(image =>
            (async () => { // Wrap each image processing in an async function
                try {
                    // 1. Fetch image content as Base64 using the ID
                    const imageBase64 = await fetchImageContentAsBase64(image.id);

                    if (!imageBase64) {
                        console.warn(`Skipping face detection for ${image.name} (${image.id}), failed to get content.`);
                        return null; // Return null if content fetch failed
                    }

                    // 2. Detect faces using the Base64 content
                    const visionResponse = await detectFaces(imageBase64);

                    // --- TEMPORARY LOGGING ---
                    if (image.name === 'YOUR_TEST_IMAGE_NAME.jpg') { // <-- Replace with an image name you want to check
                       console.log(`Vision API Raw Response for ${image.name}:`, JSON.stringify(visionResponse?.responses?.[0]?.faceAnnotations, null, 2));
                    }
                    // --- END TEMPORARY LOGGING ---

                    // 3. Process the response
                    const imageProperties = visionResponse?.imagePropertiesAnnotation; // Get the whole annotation object

                    if (visionResponse?.faceAnnotations) { // Check faceAnnotations directly
                        const faceAnnotations = visionResponse.faceAnnotations;
                        // console.log(`Found ${faceAnnotations.length} faces in image: ${image.name} (${image.id})`); // Can be noisy

                        const facesForThisImage: FaceInfo[] = faceAnnotations.map((face: any) => {
                            const faceId = generateFaceId(face);
                            let boundingBox: BoundingBox = { x1: 0, y1: 0, x2: 1, y2: 1 };
                            if (face.boundingPoly?.normalizedVertices?.length === 4) {
                                const vertices = face.boundingPoly.normalizedVertices;
                                const xCoords = vertices.map((v: { x?: number }) => v.x || 0);
                                const yCoords = vertices.map((v: { y?: number }) => v.y || 0);
                                boundingBox = {
                                    x1: Math.min(...xCoords),
                                    y1: Math.min(...yCoords),
                                    x2: Math.max(...xCoords),
                                    y2: Math.max(...yCoords),
                                };
                            } else {
                                console.warn(`Missing normalizedVertices for face in ${image.name} (${image.id})`);
                            }
                            return {
                                faceId,
                                boundingBox,
                                boundingPoly: face.boundingPoly?.vertices || undefined
                            };
                        }).filter((f: FaceInfo | null): f is FaceInfo => f !== null);

                        // Return the successful analysis object
                        return {
                            imageId: image.id,
                            imageUrl: image.url,
                            faces: facesForThisImage,
                            // Access width/height if available (check actual structure)
                            // Note: Vision API doesn't directly return width/height.
                            // imagePropertiesAnnotation contains dominantColors, cropHints etc.
                            // We might not get exact dimensions this way.
                            // width: imageProperties?.someFieldRepresentingWidth,
                            // height: imageProperties?.someFieldRepresentingHeight,
                        } as ImageAnalysis;

                    } else {
                        // console.log(`No faces found in Vision API response for image: ${image.name} (${image.id})`);
                        if (visionResponse?.responses?.[0]?.error) {
                            console.warn(`Vision API returned error for ${image.name}:`, visionResponse.responses[0].error.message);
                        }
                        return null; // Return null if no faces or error
                    }
                } catch (error) {
                    console.error(`Error processing image ${image.name} (${image.id}) in batch:`, error);
                    return null; // Return null on error
                }
            })() // Immediately invoke the async function
        );

        // Wait for the current batch of promises to settle
        const batchResults = await Promise.allSettled(batchPromises);

        // Collect successful results from the batch
        batchResults.forEach(result => {
            if (result.status === 'fulfilled' && result.value) {
                allAnalyses.push(result.value); // Add successful analysis
            } else if (result.status === 'rejected') {
                // Error already logged inside the async function
            }
        });
    } // End of loop through batches

    console.log(`Finished getImageAnalyses. Found analyses for: ${allAnalyses.length} images out of ${images.length}.`);
    return allAnalyses;
}

// Make sure ImageAnalysis and FaceInfo types are defined or imported correctly
interface BoundingBox { x1: number; y1: number; x2: number; y2: number; }
interface FaceInfo { faceId: string; boundingBox: BoundingBox; boundingPoly?: google.cloud.vision.v1.IVertex[]; }
interface ImageAnalysis { imageId: string; imageUrl: string; faces: FaceInfo[]; width?: number; height?: number; } 