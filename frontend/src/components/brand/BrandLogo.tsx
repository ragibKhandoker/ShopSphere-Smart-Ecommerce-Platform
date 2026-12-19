import { useState } from 'react';
import { fixedImg } from '../../utils/image.js';

/** A brand's logo, whole on a white tile, or the first letter of its name when it has none (or it fails to load). */
export default function BrandLogo({ name, logo, size, className = '' }: { name: string; logo: string; size: number; className?: string }) {
  const [broken, setBroken] = useState('');
  const show = Boolean(logo) && broken !== logo;
  return (
    <span
      className={`brand-logo ${show ? '' : 'brand-logo--letter'} ${className}`}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.42) }}
      aria-hidden="true"
    >
      {show ? (
        <img {...fixedImg(logo, size)} alt="" loading="lazy" decoding="async" onError={() => setBroken(logo)} />
      ) : (
        ([...name.trim()][0] ?? 'B').toUpperCase()
      )}
    </span>
  );
}
