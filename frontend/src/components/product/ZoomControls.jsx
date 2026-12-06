import { Minus, Plus, RotateCcw } from 'lucide-react';

// "- 100% + reset" control group, shared with the product page photo.
export default function ZoomControls({ pz, className = '' }) {
  return (
    <div className={`zoom-controls ${className}`} role="group" aria-label="Zoom">
      <button type="button" onClick={pz.zoomOut} disabled={!pz.canZoomOut} aria-label="Zoom out" title="Zoom out">
        <Minus size={18} />
      </button>
      <span className="zoom-controls__pct" aria-live="polite">
        {Math.round(pz.view.s * 100)}%
      </span>
      <button type="button" onClick={pz.zoomIn} disabled={!pz.canZoomIn} aria-label="Zoom in" title="Zoom in">
        <Plus size={18} />
      </button>
      <button type="button" onClick={pz.reset} disabled={!pz.zoomed} aria-label="Reset zoom" title="Reset zoom">
        <RotateCcw size={16} />
      </button>
    </div>
  );
}
