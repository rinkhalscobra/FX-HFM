import React from 'react';

interface BrandLogoProps {
  className?: string;
  cropPadding?: boolean;
}

const BrandLogo: React.FC<BrandLogoProps> = ({ className = '', cropPadding = false }) => {
  const logo = (
    <img
      src="/logo.png"
      alt="HFM"
      className={cropPadding ? undefined : `block object-contain ${className}`}
      draggable={false}
    />
  );

  return cropPadding ? (
    <span className={`brand-logo-cropped ${className}`}>{logo}</span>
  ) : logo;
};

export default BrandLogo;
