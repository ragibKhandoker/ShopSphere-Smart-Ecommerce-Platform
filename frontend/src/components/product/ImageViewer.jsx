import { X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import usePanZoom from '../../hooks/usePanZoom.js';
import { sized } from '../../utils/image.js';
import ZoomControls from './ZoomControls.jsx';

// Full-screen photo viewer with zoom in/out.
// Buttons: - / + / reset. Mouse: wheel or click to zoom, drag to move.
// Touch: pinch or double-tap to zoom, drag to move.
// Keyboard: + / - to zoom, 0 to reset, arrows to move, Esc to close.
export default function ImageViewer({ src, alt, onClose }) {
  const pz = usePanZoom({ wheel: true, clickToggle: true, doubleTap: true });
  const { zoomIn, zoomOut, reset, panBy, zoomed } = pz;
  const closeRef = useRef(null);

  // Lock page scroll, focus the close button, and give focus back when closed.
  useEffect(() => {
    const previous = document.activeElement;
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();
    return () => {
      document.body.style.overflow = overflow;
      previous?.focus?.();
    };
  }, []);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === '+' || e.key === '=') zoomIn();
      else if (e.key === '-' || e.key === '_') zoomOut();
      else if (e.key === '0') reset();
      else if (e.key.startsWith('Arrow') && zoomed) {
        e.preventDefault();
        const d = 60;
        panBy(e.key === 'ArrowLeft' ? d : e.key === 'ArrowRight' ? -d : 0, e.key === 'ArrowUp' ? d : e.key === 'ArrowDown' ? -d : 0);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoomed, zoomIn, zoomOut, reset, panBy, onClose]);

  const touch = window.matchMedia('(pointer: coarse)').matches;
  let hint = touch ? 'Pinch or double-tap to zoom' : 'Click the photo or scroll to zoom in';
  if (zoomed) hint = touch ? 'Drag to move around. Double-tap to zoom out.' : 'Drag to move around. Click to zoom out.';

  // Rendered at the end of <body> so it covers the sticky header and everything else.
  return createPortal(
    <div className="viewer" role="dialog" aria-modal="true" aria-label={`${alt}, zoomable photo`}>
      <div className="viewer__bar">
        <span className="viewer__title">{alt}</span>
        <ZoomControls pz={pz} className="viewer__tools" />
        <button ref={closeRef} type="button" className="viewer__close" onClick={onClose} aria-label="Close" title="Close (Esc)">
          <X size={20} />
        </button>
      </div>

      <div
        ref={pz.stageRef}
        className={`viewer__stage ${zoomed ? 'is-zoomed' : ''} ${pz.dragging ? 'is-dragging' : ''}`}
        {...pz.handlers}
        onClick={() => {
          // A click on the dark area around the photo closes the viewer.
          if (!pz.downOnImage.current && !pz.moved.current && !zoomed) onClose();
        }}
      >
        <img ref={pz.imgRef} src={sized(src, 1600)} alt={alt} draggable="false" style={{ transform: pz.transform }} />
      </div>

      <p className="viewer__hint">{hint}</p>
    </div>,
    document.body,
  );
}
