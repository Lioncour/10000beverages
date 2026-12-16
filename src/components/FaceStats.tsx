import React from 'react';
import { UniqueFaceStat } from '../App'; // Import the interface
import './FaceStats.css';

interface FaceStatsProps {
  faces: UniqueFaceStat[];
  isLoading: boolean;
  error: string | null;
}

// Helper function to calculate background style for cropping
const getFaceStyle = (imageUrl: string, box: UniqueFaceStat['boundingBox']): React.CSSProperties => {
  // Calculate size and position based on fractional coordinates
  const widthPercent = (box.x2 - box.x1) * 100;
  const heightPercent = (box.y2 - box.y1) * 100;
  const xPercent = box.x1 * 100;
  const yPercent = box.y1 * 100;

  return {
    backgroundImage: `url(${imageUrl})`,
    // Adjust background size so the face fills the container
    // This assumes the container is square. Adjust if needed.
    backgroundSize: `${100 / widthPercent * 100}% ${100 / heightPercent * 100}%`,
    // Position the background image so the top-left of the face aligns
    backgroundPosition: `-${xPercent / widthPercent * 100}% -${yPercent / heightPercent * 100}%`,
    backgroundRepeat: 'no-repeat',
  };
};


function FaceStats({ faces, isLoading, error }: FaceStatsProps) {
  if (isLoading) {
    return <div className="face-stats-container"><p>Loading face stats...</p></div>;
  }

  if (error) {
    return <div className="face-stats-container"><p style={{ color: 'red' }}>{error}</p></div>;
  }

  if (faces.length === 0) {
    return <div className="face-stats-container"><p>No faces detected yet.</p></div>;
  }

  return (
    <div className="face-stats-container">
      <h2>Detected Faces ({faces.length} unique)</h2>
      <div className="faces-list">
        {faces.map(face => (
          <div key={face.faceId} className="face-stat-item" title={`Face ID: ${face.faceId}\nAppears in ${face.count} image(s)`}>
            <div
              className="face-image-crop"
              style={getFaceStyle(face.imageUrl, face.boundingBox)}
            >
              {/* Face image is shown via background */}
            </div>
            <span className="face-count">{face.count}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default FaceStats; 