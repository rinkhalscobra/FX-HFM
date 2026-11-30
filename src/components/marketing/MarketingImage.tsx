import { translate, useLocale } from '../../lib/localization';
import type { ImgHTMLAttributes } from "react";
import { marketingImages, type MarketingImageKey } from "../../constants/marketingImages";

type MarketingImageProps = Omit<
  ImgHTMLAttributes<HTMLImageElement>,
  "src" | "srcSet" | "alt" | "width" | "height"
> & { image: MarketingImageKey };

/** Local responsive photographs with a descriptive, placement-specific alternative. */
export function MarketingImage({
  image,
  sizes = "(min-width: 1380px) 720px, (min-width: 1024px) 52vw, calc(100vw - 40px)",
  style,
  ...props
}: MarketingImageProps) {
  useLocale();
  const asset = marketingImages[image];

  return (
    <img
      {...props}
      src={asset.src}
      srcSet={asset.srcSet}
      sizes={sizes}
      alt={translate(asset.alt)}
      width={1440}
      height={960}
      decoding="async"
      style={{ objectPosition: asset.position, ...style }}
    />
  );
}
