import { useCallback, useEffect, useRef, useState } from 'react';

export const ZOOM_MIN = 1;
export const ZOOM_MAX = 4;
export const ZOOM_STEP = 0.5;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const RESET = { s: 1, x: 0, y: 0 };

// Zoom and drag for a photo inside a frame ("stage"). Used by the product page photo and
// the full-screen viewer.
// - Buttons call zoomIn / zoomOut / reset.
// - Drag (mouse or finger) moves a zoomed photo; pinch zooms on touch screens.
// - Options: `wheel` zooms with the mouse wheel, `clickToggle` zooms in/out on a mouse click,
//   `doubleTap` zooms in/out on a double tap.
export default function usePanZoom({ wheel = false, clickToggle = false, doubleTap = false } = {}) {
  const [view, setView] = useState(RESET);
  const [dragging, setDragging] = useState(false);
  const stageRef = useRef(null);
  const imgRef = useRef(null);
  const pointers = useRef(new Map());
  const gesture = useRef(null);
  const lastTap = useRef(0);
  const moved = useRef(false); // true if the last press was a drag, not a click
  const downOnImage = useRef(false);
  const viewRef = useRef(view);
  viewRef.current = view;

  // Keep the photo covering its frame: it can't be dragged out of view.
  const limit = useCallback((s, x, y) => {
    const img = imgRef.current;
    if (!img) return { s, x, y };
    const maxX = ((s - 1) * img.offsetWidth) / 2;
    const maxY = ((s - 1) * img.offsetHeight) / 2;
    return { s, x: clamp(x, -maxX, maxX), y: clamp(y, -maxY, maxY) };
  }, []);

  // Zoom to `next`, keeping the point (cx, cy) (measured from the centre of the stage) still.
  const zoomTo = useCallback(
    (next, cx = 0, cy = 0) => {
      setView((v) => {
        const s = clamp(next, ZOOM_MIN, ZOOM_MAX);
        const k = s / v.s;
        return limit(s, cx - k * (cx - v.x), cy - k * (cy - v.y));
      });
    },
    [limit],
  );

  const zoomIn = useCallback(() => zoomTo(viewRef.current.s + ZOOM_STEP), [zoomTo]);
  const zoomOut = useCallback(() => zoomTo(viewRef.current.s - ZOOM_STEP), [zoomTo]);
  const reset = useCallback(() => setView(RESET), []);
  const panBy = useCallback((dx, dy) => setView((v) => limit(v.s, v.x + dx, v.y + dy)), [limit]);

  const fromCentre = (clientX, clientY) => {
    const r = stageRef.current.getBoundingClientRect();
    return [clientX - (r.left + r.width / 2), clientY - (r.top + r.height / 2)];
  };

  // Wheel needs a non-passive listener so the page doesn't scroll at the same time.
  useEffect(() => {
    const stage = stageRef.current;
    if (!wheel || !stage) return undefined;
    const onWheel = (e) => {
      e.preventDefault();
      const r = stage.getBoundingClientRect();
      const cx = e.clientX - (r.left + r.width / 2);
      const cy = e.clientY - (r.top + r.height / 2);
      setView((v) => {
        const s = clamp(v.s * Math.exp(-e.deltaY * 0.0015), ZOOM_MIN, ZOOM_MAX);
        const k = s / v.s;
        return limit(s, cx - k * (cx - v.x), cy - k * (cy - v.y));
      });
    };
    stage.addEventListener('wheel', onWheel, { passive: false });
    return () => stage.removeEventListener('wheel', onWheel);
  }, [wheel, limit]);

  const onPointerDown = (e) => {
    if (e.button !== 0) return;
    if (e.isPrimary) pointers.current.clear(); // a new gesture: forget pointers that never lifted here
    downOnImage.current = e.target === imgRef.current;
    moved.current = false;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      gesture.current = { type: 'pinch', dist: Math.hypot(a.x - b.x, a.y - b.y), start: viewRef.current };
      return;
    }

    if (doubleTap && e.pointerType !== 'mouse') {
      const now = Date.now();
      if (now - lastTap.current < 300) {
        lastTap.current = 0;
        if (viewRef.current.s > 1) setView(RESET);
        else zoomTo(2.5, ...fromCentre(e.clientX, e.clientY));
        return;
      }
      lastTap.current = now;
    }

    // Only grab the pointer when there is something to drag, so a plain click still
    // reaches the photo (and page scrolling on phones keeps working at 100%).
    if (viewRef.current.s > 1 || clickToggle) e.currentTarget.setPointerCapture(e.pointerId);
    gesture.current = { type: 'pan', x: e.clientX, y: e.clientY, start: viewRef.current };
    if (viewRef.current.s > 1) setDragging(true);
  };

  const onPointerMove = (e) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    if (!g) return;

    if (g.type === 'pinch' && pointers.current.size === 2) {
      moved.current = true;
      const [a, b] = [...pointers.current.values()];
      const [cx, cy] = fromCentre((a.x + b.x) / 2, (a.y + b.y) / 2);
      const s = clamp((g.start.s * Math.hypot(a.x - b.x, a.y - b.y)) / g.dist, ZOOM_MIN, ZOOM_MAX);
      const k = s / g.start.s;
      setView(limit(s, cx - k * (cx - g.start.x), cy - k * (cy - g.start.y)));
    } else if (g.type === 'pan') {
      if (Math.hypot(e.clientX - g.x, e.clientY - g.y) > 5) moved.current = true;
      if (g.start.s > 1) setView(limit(g.start.s, g.start.x + e.clientX - g.x, g.start.y + e.clientY - g.y));
    }
  };

  const onPointerUp = (e) => {
    const g = gesture.current;
    if (
      clickToggle &&
      e.type === 'pointerup' &&
      e.pointerType === 'mouse' &&
      g?.type === 'pan' &&
      !moved.current &&
      downOnImage.current
    ) {
      if (viewRef.current.s > 1) setView(RESET);
      else zoomTo(2.5, ...fromCentre(e.clientX, e.clientY));
    }
    pointers.current.delete(e.pointerId);
    if (pointers.current.size === 1) {
      // Pinch ended with one finger still down: carry on dragging from here.
      const [p] = [...pointers.current.values()];
      gesture.current = { type: 'pan', x: p.x, y: p.y, start: viewRef.current };
    } else if (pointers.current.size === 0) {
      gesture.current = null;
      setDragging(false);
    }
  };

  return {
    view,
    zoomed: view.s > 1,
    dragging,
    stageRef,
    imgRef,
    zoomIn,
    zoomOut,
    reset,
    panBy,
    moved,
    downOnImage,
    canZoomIn: view.s < ZOOM_MAX,
    canZoomOut: view.s > ZOOM_MIN,
    transform: `translate(${view.x}px, ${view.y}px) scale(${view.s})`,
    handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp },
  };
}
