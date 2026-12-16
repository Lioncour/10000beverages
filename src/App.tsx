import React, { useEffect, useState, useCallback } from 'react'
import {
  initializeGisClient,
  requestAccessToken,
  signOut,
  getSignInStatus,
  addSignInListener,
  removeSignInListener,
  fetchImagesFromDrive
} from './services/auth'
import { getImageAnalyses } from './services/faces'
import './App.css'  // We'll create this file next
import { updateFavicon } from '../public/favicon'
import ImageItem from './components/ImageItem'

interface Image {
  id: string
  url: string
  name: string
  date: string
  number: number // Position in the grid
}

// Add FaceData to existing interfaces
interface FaceData {
  id: string;
  imageUrls: string[];
  thumbnailUrl: string;
  count: number;
  name: string;
}

// Define interfaces if not imported (adjust based on actual data)
interface BoundingBox { x1: number; y1: number; x2: number; y2: number; }
interface FaceInfo { faceId: string; boundingBox: BoundingBox; }
interface ImageAnalysis { imageId: string; imageUrl: string; faces: FaceInfo[]; }

// Define the structure for the processed face data passed to FaceStats
export interface UniqueFaceStat {
  faceId: string;
  count: number; // Number of images this face appears in
  imageUrl: string; // URL of the first image this face was seen in
  boundingBox: BoundingBox; // Bounding box in that image
}

// Helper function to calculate background style for cropping and zooming
const getFaceStyle = (imageUrl: string, box: BoundingBox): React.CSSProperties => {
    const boxWidth = box.x2 - box.x1;
    const boxHeight = box.y2 - box.y1;

    // --- Basic Validation ---
    if (!imageUrl || boxWidth <= 0 || boxHeight <= 0) {
        console.warn("getFaceStyle: Invalid input", { imageUrl, box });
        // Return a default style for the white circle case
        return {
            backgroundColor: '#eee', // Placeholder background
            borderRadius: '50%',
            overflow: 'hidden',
        };
    }

    const zoomFactor = 3.5;
    // Background size in percentage relative to the container
    const backgroundWidthPercent = (1 / boxWidth) * 100 * zoomFactor;
    const backgroundHeightPercent = (1 / boxHeight) * 100 * zoomFactor;

    // Center of the face box (relative to original image, 0.0 to 1.0)
    const boxCenterX = box.x1 + boxWidth / 2;
    const boxCenterY = box.y1 + boxHeight / 2;

    // --- Centering Logic (MDN-based approach) ---
    // Calculate the raw offset needed to align face center with container center (50%)
    const offsetX = 50 - (boxCenterX * backgroundWidthPercent);
    const offsetY = 50 - (boxCenterY * backgroundHeightPercent);

    // Scale the offset based on the difference between container size (100%) and background size
    // Avoid division by zero if background size is exactly 100% (though unlikely with zoom)
    const scaleX = (100 - backgroundWidthPercent) !== 0 ? 100 / (100 - backgroundWidthPercent) : 1;
    const scaleY = (100 - backgroundHeightPercent) !== 0 ? 100 / (100 - backgroundHeightPercent) : 1;

    const finalPositionX = offsetX * scaleX;
    const finalPositionY = offsetY * scaleY;

    // --- Logging for Debugging ---
    // console.log("getFaceStyle:", {
    //     imageUrl,
    //     box,
    //     bgW: backgroundWidthPercent, bgH: backgroundHeightPercent,
    //     faceX: boxCenterX, faceY: boxCenterY,
    //     offsetX, offsetY,
    //     scaleX, scaleY,
    //     finalX: finalPositionX, finalY: finalPositionY
    // });
    // --- End Logging ---


    return {
        backgroundImage: `url(${imageUrl})`,
        backgroundSize: `${backgroundWidthPercent}% ${backgroundHeightPercent}%`,
        // Apply the calculated final position percentages
        backgroundPosition: `${finalPositionX}% ${finalPositionY}%`,
        backgroundRepeat: 'no-repeat',
        borderRadius: '50%',
        overflow: 'hidden',
        backgroundColor: '#333', // Add a dark fallback background
    };
};

function App() {
  const [images, setImages] = useState<Image[]>([])
  const [faces, setFaces] = useState<FaceData[]>([])
  const [loading, setLoading] = useState(true)
  const [selectedImage, setSelectedImage] = useState<Image | null>(null)
  const [selectedUniqueFace, setSelectedUniqueFace] = useState<UniqueFaceStat | null>(null)
  const [uniqueFaces, setUniqueFaces] = useState<UniqueFaceStat[]>([])
  const [isLoadingFaces, setIsLoadingFaces] = useState(false)
  const [faceError, setFaceError] = useState<string | null>(null)

  // --- New Auth State ---
  const [isGisLoaded, setIsGisLoaded] = useState(false)
  const [isGisInitialized, setIsGisInitialized] = useState(false)
  const [isSignedIn, setIsSignedIn] = useState(false)
  const [authError, setAuthError] = useState<string | null>(null)
  // --- End New Auth State ---

  // --- Initialize Google GIS Client ---
  useEffect(() => {
    const checkGisLoaded = () => {
        if (window.google?.accounts?.id && window.google?.accounts?.oauth2) {
            console.log("Google Identity Services script loaded.");
            setIsGisLoaded(true);
            initializeGisClient(() => {
                setIsGisInitialized(true);
                setIsSignedIn(getSignInStatus());
            });
        } else {
            console.log("Waiting for Google Identity Services script...");
            setTimeout(checkGisLoaded, 100);
        }
    };
    checkGisLoaded();

    const handleSignInChange = (signedIn: boolean) => {
        console.log("App.tsx received sign-in change:", signedIn);
        setIsSignedIn(signedIn);
        if (!signedIn) {
            setImages([]);
            setUniqueFaces([]);
            setLoading(false);
        }
    };
    addSignInListener(handleSignInChange);

    return () => {
        removeSignInListener(handleSignInChange);
    };
  }, []);

  // --- Load Images Effect (depends on GIS init and sign-in state) ---
  useEffect(() => {
    if (!isGisInitialized || !isSignedIn) {
        setLoading(false);
        return;
    }

    async function loadImages() {
      setLoading(true);
      setAuthError(null);
      try {
        console.log('Starting to fetch images from Drive...');
        const fetchedImages = await fetchImagesFromDrive();
        console.log('Fetched images:', fetchedImages);

        if (fetchedImages.length === 0) {
          console.warn('No images fetched from Drive');
          setImages([]);
          return;
        }

        const sortedImages = fetchedImages
          .sort((a, b) => {
             const [dayA, monthA, yearA] = a.date.split('.');
             const [dayB, monthB, yearB] = b.date.split('.');
             const dateA = new Date(Number(yearA), Number(monthA) - 1, Number(dayA));
             const dateB = new Date(Number(yearB), Number(monthB) - 1, Number(dayB));
             return dateB.getTime() - dateA.getTime();
          })
          .map((img, index) => ({
            ...img,
            number: fetchedImages.length - index
          }));

        console.log('Sorted images:', sortedImages);
        setImages(sortedImages);
      } catch (error) {
        console.error('Error loading images from Drive:', error);
        setAuthError("Failed to load images from Google Drive.");
        setLoading(false);
        setImages([]);
      }
    }
    loadImages();
  }, [isGisInitialized, isSignedIn]);

  // --- Process Faces Effect (depends on GIS init, sign-in, and images being loaded) ---
  useEffect(() => {
    if (!isGisInitialized || !isSignedIn || images.length === 0) {
      setIsLoadingFaces(false);
      setUniqueFaces([]);
      if (!loading && images.length === 0) setLoading(false);
      return;
    }

    const processFaceData = async () => {
       setIsLoadingFaces(true);
       setFaceError(null);
       setUniqueFaces([]);

       const imagesToProcess = images.slice(0, 2);
       console.log(`Limiting face analysis to the first ${imagesToProcess.length} images for testing.`);

      try {
        const analyses: ImageAnalysis[] = await getImageAnalyses(imagesToProcess);

        if (!analyses || analyses.length === 0) {
          console.log("No face analysis results returned.");
          setUniqueFaces([]);
          setIsLoadingFaces(false);
          setLoading(false);
          return;
        }

        console.log("Processing face analysis results:", analyses);
        const faceMap = new Map<string, { count: number; firstImageUrl: string; firstBoundingBox: BoundingBox }>();
        const imagesPerFace = new Map<string, Set<string>>();

        analyses.forEach(analysis => {
          analysis.faces.forEach(face => {
            // --- TEMPORARY LOGGING ---
            console.log(`Processing Face - ImageID: ${analysis.imageId}, FaceID: ${face.faceId}`);
            // --- END TEMPORARY LOGGING ---

            if (!faceMap.has(face.faceId)) {
              faceMap.set(face.faceId, {
                count: 0,
                firstImageUrl: analysis.imageUrl,
                firstBoundingBox: face.boundingBox,
              });
              imagesPerFace.set(face.faceId, new Set());
            }
            imagesPerFace.get(face.faceId)?.add(analysis.imageId);
          });
        });

        const processedFaces: UniqueFaceStat[] = Array.from(faceMap.entries()).map(([faceId, data]) => ({
          faceId: faceId,
          imageUrl: data.firstImageUrl,
          boundingBox: data.firstBoundingBox,
          count: imagesPerFace.get(faceId)?.size || 0,
        }));

        // --- ADD LOGGING HERE ---
        console.log("Raw Processed Faces (before sort/slice):", JSON.stringify(processedFaces, null, 2));
        // --- END LOGGING ---

        processedFaces.sort((a, b) => b.count - a.count);
        console.log("Processed unique faces (after sort):", processedFaces);
        setUniqueFaces(processedFaces);

      } catch (err) {
        console.error("Error processing face data:", err);
        setFaceError("Failed to analyze faces.");
        setUniqueFaces([]);
      } finally {
        setIsLoadingFaces(false);
        setLoading(false);
      }
    };

    processFaceData();
  }, [isGisInitialized, isSignedIn, JSON.stringify(images.map(i => i.id))]);

  const handleKeyPress = useCallback((e: KeyboardEvent) => {
    if (selectedImage) {
      const currentIndex = images.findIndex(img => img.id === selectedImage.id);
      if (e.key === 'ArrowRight' && currentIndex !== -1 && currentIndex < images.length - 1) {
        setSelectedImage(images[currentIndex + 1])
      } else if (e.key === 'ArrowLeft' && currentIndex !== -1 && currentIndex > 0) {
        setSelectedImage(images[currentIndex - 1])
      } else if (e.key === 'Escape') {
        setSelectedImage(null)
        setSelectedUniqueFace(null)
      }
    } else if (selectedUniqueFace && e.key === 'Escape') {
      setSelectedUniqueFace(null)
    } else if (e.key === 'Escape') {
      setSelectedImage(null)
      setSelectedUniqueFace(null)
    }
  }, [selectedImage, selectedUniqueFace, images])

  useEffect(() => {
    window.addEventListener('keydown', handleKeyPress)
    return () => window.removeEventListener('keydown', handleKeyPress)
  }, [handleKeyPress])

  const handleFaceClick = (face: UniqueFaceStat) => {
    console.log("Clicked unique face:", face);
    setSelectedUniqueFace(face);
  };

  // --- Render Logic ---
  const handleSignInClick = () => {
    requestAccessToken();
  };

  const handleSignOutClick = () => {
    signOut();
  };

  if (!isGisLoaded || !isGisInitialized) {
      return <div className="loading">Initializing Google Sign-In...</div>;
  }

  if (!isSignedIn) {
      return (
          <div className="container sign-in-prompt">
              <h2>Please Sign In</h2>
              <p>Sign in with your Google Account to view images from Google Drive.</p>
              <button onClick={handleSignInClick} className="button-signin">
                  Sign In with Google
              </button>
              {authError && <p className="error-message">{authError}</p>}
          </div>
      );
  }

  const topFaces = uniqueFaces.slice(0, 3);

  return (
    <div className="container">
       <button onClick={handleSignOutClick} className="button-signout">
           Sign Out
       </button>

       {authError && <p className="error-message">{authError}</p>}

       {(loading || isLoadingFaces) && <div className="loading">Loading beverages and analyzing faces...</div>}

       {!loading && !isLoadingFaces && images.length === 0 && !authError && (
           <p>No images found in your Google Drive folder (or check console for errors).</p>
       )}

       {!loading && !isLoadingFaces && images.length > 0 && (
           <div className="image-grid">
               <div className="counter-container">
                   <div className="counter">
                       <span className="current">{images.length}</span>
                       <span className="total">/10000</span>
                       <span className="label">beverages</span>
                   </div>
               </div>

               {/* --- Log Top Faces Data --- */}
               {console.log("Rendering Top Faces:", topFaces)}
               {/* --- End Log --- */}

               {[0, 1, 2].map(index => {
                   const face = topFaces[index];
                   // --- Log Individual Face Data ---
                   // console.log(`Rendering face slot ${index}:`, face);
                   // --- End Log ---

                   if (faceError && index === 0) {
                       return <div key={`face-slot-${index}`} className="image-container face-error-grid"><p>Error loading faces</p></div>;
                   } else if (faceError) {
                       return <div key={`face-slot-${index}`} className="image-container face-placeholder-grid face-placeholder-empty"></div>;
                   } else if (face) {
                       // --- Log Style Input ---
                       // console.log(`Applying style for face ${index}:`, { url: face.imageUrl, box: face.boundingBox });
                       // --- End Log ---
                       return (
                           <div key={face.faceId} className="image-container face-grid-item" title={`Appears in ${face.count} image(s)`} onClick={() => handleFaceClick(face)}>
                               <div className="face-image-crop-grid" style={getFaceStyle(face.imageUrl, face.boundingBox)}></div>
                               <div className="face-count-grid">{face.count}</div>
                           </div>
                       );
                   } else {
                       const isEmptyPlaceholder = !faceError && index >= topFaces.length;
                       return (
                           <div key={`face-slot-${index}`} className="image-container face-placeholder-grid face-placeholder-empty">
                               {isEmptyPlaceholder && uniqueFaces.length === 0 && !faceError && <p>No faces found</p>}
                           </div>
                       );
                   }
               })}
               {images.slice(0, 20).map(image => (
                   <ImageItem
                       key={image.id}
                       image={image}
                       onClick={setSelectedImage}
                   />
               ))}
           </div>
       )}

      {selectedImage && (
        <div className="modal" onClick={() => setSelectedImage(null)}>
          <div className="modal-content" onClick={e => e.stopPropagation()}>
            <button
              className="modal-close-button"
              onClick={() => setSelectedImage(null)}
              aria-label="Close image view"
            >
              &times;
            </button>
            <img src={selectedImage.url} alt={selectedImage.name} />
            <div className="modal-info">
              <span className="modal-date">{selectedImage.date}</span>
              <span className="modal-number">#{selectedImage.number}</span>
            </div>
          </div>
        </div>
      )}

      {selectedUniqueFace && (
        <div className="modal" onClick={() => setSelectedUniqueFace(null)}>
          <div className="modal-content face-modal-content" onClick={e => e.stopPropagation()}>
            <button
              className="modal-close-button"
              onClick={() => setSelectedUniqueFace(null)}
              aria-label="Close face view"
            >
              &times;
            </button>
            <div className="face-modal-image">
               <div
                 className="face-image-crop-modal"
                 style={getFaceStyle(selectedUniqueFace.imageUrl, selectedUniqueFace.boundingBox)}
               ></div>
            </div>
            <div className="modal-info">
              <span className="modal-count">Appears in {selectedUniqueFace.count} image(s)</span>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default App 