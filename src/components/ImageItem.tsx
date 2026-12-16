import React, { useState, useEffect, useRef } from 'react';

interface Image {
    id: string;
    url: string;
    name: string;
    date: string;
    number: number;
}

interface ImageItemProps {
    image: Image;
    onClick: (image: Image) => void;
}

const ImageItem: React.FC<ImageItemProps> = ({ image, onClick }) => {
    const [isVisible, setIsVisible] = useState(false);
    const [hasError, setHasError] = useState(false);
    const placeholderRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const observer = new IntersectionObserver(
            (entries) => {
                entries.forEach((entry) => {
                    // When the placeholder is intersecting the viewport, set isVisible to true
                    if (entry.isIntersecting) {
                        setIsVisible(true);
                        // No need to unobserve if we only load once
                        // observer.unobserve(entry.target);
                    }
                });
            },
            {
                rootMargin: '0px 0px 100px 0px', // Load images slightly before they enter viewport
                threshold: 0.01 // Trigger even if only 1% is visible
            }
        );

        const currentRef = placeholderRef.current;
        if (currentRef) {
            observer.observe(currentRef);
        }

        // Cleanup observer on component unmount
        return () => {
            if (currentRef) {
                observer.unobserve(currentRef);
            }
        };
    }, []); // Empty dependency array ensures this runs only once on mount

    const handleError = () => {
        console.error('Image failed to load:', image.url);
        setHasError(true);
    };

    return (
        <div
            ref={placeholderRef}
            className={`image-container ${hasError ? 'image-load-error' : ''}`}
            onClick={() => !hasError && onClick(image)} // Only allow click if no error
        >
            {isVisible && !hasError ? (
                <img
                    src={image.url}
                    alt={image.name}
                    crossOrigin="anonymous"
                    onError={handleError}
                    loading="lazy" // Native browser lazy loading (good fallback)
                />
            ) : (
                 // Render placeholder content or nothing while not visible/loading
                 // The background color is set by .image-container
                 null
            )}
            {hasError && <div className="image-error-overlay">Load Error</div>}
            <div className="image-number">#{image.number}</div>
        </div>
    );
};

export default ImageItem; 