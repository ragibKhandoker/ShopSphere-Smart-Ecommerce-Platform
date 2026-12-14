import { ImageOff } from 'lucide-react';
import { fixedImg } from '../../utils/image.js';

/** The photo of an order line, also when the product had none. */
export default function ItemPhoto({ image, size }: { image: string; size: number }) {
  return image ? (
    <img className="so-photo" {...fixedImg(image, size)} width={size} height={size} alt="" loading="lazy" decoding="async" />
  ) : (
    <span className="so-photo" style={{ width: size, height: size }} aria-hidden="true">
      <ImageOff size={16} />
    </span>
  );
}
