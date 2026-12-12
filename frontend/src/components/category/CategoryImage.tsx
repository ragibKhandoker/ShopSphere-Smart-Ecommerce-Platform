import { Shapes } from 'lucide-react';
import { useState } from 'react';
import { fixedImg } from '../../utils/image.js';

/** A category's picture in a box sized by CSS, or an icon when it has none (or it fails to load). */
export default function CategoryImage({ image, size, className = '' }: { image: string; size: number; className?: string }) {
  const [broken, setBroken] = useState('');
  const show = image && broken !== image;
  return (
    <span className={`cat-img ${className}`} style={{ width: size, height: size }} aria-hidden="true">
      {show ? (
        <img {...fixedImg(image, size)} alt="" loading="lazy" decoding="async" onError={() => setBroken(image)} />
      ) : (
        <Shapes size={Math.max(16, Math.min(40, Math.round(size * 0.4)))} strokeWidth={1.6} />
      )}
    </span>
  );
}
