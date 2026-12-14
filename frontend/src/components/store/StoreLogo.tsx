import { useState } from 'react';
import { fixedImg } from '../../utils/image.js';

/** A shop's logo, or the first letter of its name when it has none (or it fails to load). */
export default function StoreLogo({ name, logo, size, className = '' }: { name: string; logo: string; size: number; className?: string }) {
  const [broken, setBroken] = useState('');
  const show = logo && broken !== logo;
  return (
    <span className={`store-logo ${className}`} style={{ width: size, height: size, fontSize: Math.round(size * 0.4) }} aria-hidden="true">
      {show ? (
        <img {...fixedImg(logo, size)} alt="" decoding="async" onError={() => setBroken(logo)} />
      ) : (
        ([...name.trim()][0] ?? 'S').toUpperCase()
      )}
    </span>
  );
}
