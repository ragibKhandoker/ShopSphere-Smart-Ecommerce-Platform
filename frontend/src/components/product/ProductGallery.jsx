import { Expand } from 'lucide-react';
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import usePanZoom from '../../hooks/usePanZoom.js';
import { fixedImg, fluidImg, sized } from '../../utils/image.js';
import ZoomControls from './ZoomControls.jsx';

const ImageViewer = lazy(() => import('./ImageViewer.jsx'));

const IMAGE_SIZES = '(max-width: 860px) 100vw, 560px';

// Product photo with zoom buttons, like most big online shops:
// - "+" / "-" zoom the photo inside its frame; drag to look around; reset goes back.
// - The expand button (or clicking the photo at 100%) opens the full-screen viewer.
// Nothing happens on hover, so the photo never zooms by accident.
// Several photos: thumbnails below switch the big photo (the main photo comes first).
export default function ProductGallery({ image: mainImage, images, title, children }) {
  const photos = useMemo(() => {
    const list = [...(images ?? [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).map((i) => i.secure_url);
    return list.length ? list : [mainImage];
  }, [images, mainImage]);
  const [index, setIndex] = useState(0);
  const image = photos[index] ?? photos[0];
  const [open, setOpen] = useState(false);
  const [hiRes, setHiRes] = useState(false);
  const pz = usePanZoom();
  const { zoomed, reset } = pz;

  // Swap in a large photo the first time the user zooms, so it stays sharp.
  useEffect(() => {
    if (zoomed) setHiRes(true);
  }, [zoomed]);

  // New product: back to its main photo.
  useEffect(() => {
    setIndex(Math.max(0, (images ?? []).length ? [...images].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).findIndex((i) => i.isPrimary) : 0));
  }, [images]);

  // New photo: start again at 100%.
  useEffect(() => {
    reset();
    setHiRes(false);
  }, [image, reset]);

  const tapWord = window.matchMedia('(pointer: coarse)').matches ? 'Tap' : 'Click';
  const photo = hiRes ? { src: sized(image, 1500) } : fluidImg(image, [400, 600, 800, 1100], IMAGE_SIZES);

  return (
    <div className="pdp__media">
      <div
        ref={pz.stageRef}
        className={`pdp__gallery ${zoomed ? 'is-zoomed' : ''} ${pz.dragging ? 'is-dragging' : ''}`}
        {...pz.handlers}
        onClick={() => {
          // At 100% a click opens the full-screen view; when zoomed, clicks are drags.
          if (!zoomed && !pz.moved.current) setOpen(true);
        }}
      >
        <img
          ref={pz.imgRef}
          {...photo}
          alt={title}
          fetchPriority="high"
          decoding="async"
          draggable="false"
          style={{ transform: pz.transform }}
        />

        {children}

        <button
          type="button"
          className="pdp__expand"
          onClick={(e) => {
            e.stopPropagation();
            setOpen(true);
          }}
          onPointerDown={(e) => e.stopPropagation()}
          aria-label="Full screen view"
          title="Full screen view"
        >
          <Expand size={18} />
        </button>

        <div className="pdp__zoom-bar" onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
          <ZoomControls pz={pz} />
        </div>
      </div>

      {photos.length > 1 && (
        <div className="pdp__thumbs" role="tablist" aria-label="Product photos">
          {photos.map((src, i) => (
            <button
              key={src}
              type="button"
              role="tab"
              aria-selected={i === index}
              aria-label={`Photo ${i + 1} of ${photos.length}`}
              className={i === index ? 'is-active' : ''}
              onClick={() => setIndex(i)}
            >
              <img {...fixedImg(src, 72)} alt="" loading="lazy" decoding="async" />
            </button>
          ))}
        </div>
      )}

      <p className="pdp__zoom-hint">
        {zoomed ? 'Drag the photo to look around.' : `Use + and - to zoom. ${tapWord} the photo for full screen.`}
      </p>

      {open && (
        <Suspense fallback={null}>
          <ImageViewer src={image} alt={title} onClose={() => setOpen(false)} />
        </Suspense>
      )}
    </div>
  );
}
