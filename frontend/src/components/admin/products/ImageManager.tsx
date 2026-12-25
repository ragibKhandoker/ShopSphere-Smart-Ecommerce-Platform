import { AlertCircle, ChevronLeft, ChevronRight, GripVertical, ImagePlus, RefreshCw, Star, Trash2, UploadCloud } from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent, type DragEvent, type KeyboardEvent } from 'react';
import { sized } from '../../../utils/image.js';
import {
  ACCEPT_ATTR,
  checkFiles,
  checkReadable,
  formatBytes,
  itemSrc,
  newItem,
  withOnePrimary,
  type GalleryItem,
  type UploadLimits,
} from '../../../utils/productImages.ts';

interface ImageManagerProps {
  items: GalleryItem[];
  onChange: (items: GalleryItem[]) => void;
  limits: UploadLimits;
  disabled?: boolean;
  /** Upload progress (0–100) while the form is being saved; null otherwise. */
  progress?: number | null;
  /** A problem with the photos reported by the form or the server. */
  error?: string;
}

const TILE_TYPE = 'application/x-shopsphere-photo';

/**
 * Product photos: add (browse or drag & drop), preview, pick the main photo, reorder
 * (drag a tile, or the arrow buttons), replace and remove. Nothing is uploaded until the
 * product is saved; existing photos stay as they are unless changed here.
 */
export default function ImageManager({ items, onChange, limits, disabled = false, progress = null, error }: ImageManagerProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const replaceRef = useRef<HTMLInputElement>(null);
  const replaceKey = useRef<string | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [dropActive, setDropActive] = useState(false);
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [overKey, setOverKey] = useState<string | null>(null);

  // Free the previews of new photos when the form closes.
  const latest = useRef(items);
  latest.current = items;
  useEffect(
    () => () => {
      for (const item of latest.current) if (item.kind === 'new') URL.revokeObjectURL(item.preview);
    },
    [],
  );

  const full = items.length >= limits.maxImages;
  const uploading = progress !== null;
  const locked = disabled || uploading;

  const add = async (files: File[]) => {
    if (!files.length || locked) return;
    const { readable, errors: damaged } = await checkReadable(files, limits);
    // Against the photos as they are now: others may have been added or removed while these were opened.
    const now = latest.current;
    const { accepted, errors } = checkFiles(readable, now, limits);
    setProblems([...damaged, ...errors]);
    if (accepted.length) onChange(withOnePrimary([...now, ...accepted.map((f) => newItem(f))]));
  };

  const onPick = (e: ChangeEvent<HTMLInputElement>) => {
    add(Array.from(e.target.files ?? []));
    e.target.value = ''; // the same file can be picked again after removing it
  };

  const remove = (key: string) => {
    const item = items.find((i) => i.key === key);
    if (item?.kind === 'new') URL.revokeObjectURL(item.preview);
    setProblems([]);
    onChange(withOnePrimary(items.filter((i) => i.key !== key)));
  };

  const makePrimary = (key: string) => onChange(items.map((i) => ({ ...i, primary: i.key === key })));

  const move = (from: number, to: number) => {
    if (to < 0 || to >= items.length || from === to) return;
    const next = [...items];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    onChange(next);
  };

  const startReplace = (key: string) => {
    replaceKey.current = key;
    replaceRef.current?.click();
  };

  const onReplace = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const key = replaceKey.current;
    replaceKey.current = null;
    if (!file || !key) return;
    const { readable, errors: damaged } = await checkReadable([file], limits);
    const now = latest.current;
    const at = now.findIndex((i) => i.key === key);
    if (at < 0) return;
    const others = now.filter((i) => i.key !== key);
    const { accepted, errors } = checkFiles(readable, others, limits, 1);
    setProblems([...damaged, ...errors]);
    if (!accepted.length) return;
    const old = now[at];
    if (old.kind === 'new') URL.revokeObjectURL(old.preview);
    const next = [...now];
    next[at] = newItem(accepted[0], old.primary);
    onChange(next);
  };

  // ---- Drag & drop: files from the computer onto the drop zone, tiles onto other tiles ----

  const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer.types).includes('Files');

  const onZoneDragOver = (e: DragEvent) => {
    if (!hasFiles(e) || locked) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = full ? 'none' : 'copy';
    setDropActive(true);
  };

  const onZoneDrop = (e: DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    setDropActive(false);
    add(Array.from(e.dataTransfer.files));
  };

  const onTileDragStart = (e: DragEvent, key: string) => {
    e.dataTransfer.setData(TILE_TYPE, key);
    e.dataTransfer.effectAllowed = 'move';
    setDragKey(key);
  };

  const onTileDragOver = (e: DragEvent, key: string) => {
    if (!dragKey) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (overKey !== key) setOverKey(key);
  };

  const onTileDrop = (e: DragEvent, key: string) => {
    e.preventDefault();
    const from = items.findIndex((i) => i.key === dragKey);
    const to = items.findIndex((i) => i.key === key);
    if (from >= 0 && to >= 0) move(from, to);
    setDragKey(null);
    setOverKey(null);
  };

  const endTileDrag = () => {
    setDragKey(null);
    setOverKey(null);
  };

  const onZoneKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (!locked && !full) inputRef.current?.click();
    }
  };

  const newCount = items.filter((i) => i.kind === 'new').length;
  const shown = [...problems, ...(error && !problems.includes(error) ? [error] : [])];

  return (
    <div className={`img-manager ${locked ? 'is-locked' : ''}`}>
      <div
        className={`img-drop ${dropActive ? 'is-active' : ''} ${full ? 'is-full' : ''}`}
        role="button"
        tabIndex={locked || full ? -1 : 0}
        aria-disabled={locked || full}
        aria-describedby="img-drop-hint"
        onClick={() => !locked && !full && inputRef.current?.click()}
        onKeyDown={onZoneKey}
        onDragOver={onZoneDragOver}
        onDragEnter={onZoneDragOver}
        onDragLeave={() => setDropActive(false)}
        onDrop={onZoneDrop}
      >
        <span className="img-drop__icon" aria-hidden="true">
          {full ? <ImagePlus size={22} /> : <UploadCloud size={22} />}
        </span>
        <span className="img-drop__text">
          {full ? (
            <strong>Photo limit reached</strong>
          ) : (
            <span>
              <strong>Drag photos here</strong> or <u>browse your device</u>
            </span>
          )}
          <small id="img-drop-hint">
            JPG, PNG or WEBP · up to {formatBytes(limits.maxBytes)} each · {items.length}/{limits.maxImages} photos
          </small>
        </span>
        <input ref={inputRef} type="file" accept={ACCEPT_ATTR} multiple hidden onChange={onPick} disabled={locked} />
        <input ref={replaceRef} type="file" accept={ACCEPT_ATTR} hidden onChange={onReplace} disabled={locked} />
      </div>

      {limits.storage === 'none' && (
        <p className="img-manager__note img-manager__note--warn">
          <AlertCircle size={14} aria-hidden="true" /> Photo storage isn’t set up on the server, so uploads will fail. Ask a developer to add the Cloudinary keys.
        </p>
      )}

      {shown.length > 0 && (
        <ul className="img-manager__errors" role="alert">
          {shown.map((p) => (
            <li key={p}>
              <AlertCircle size={14} aria-hidden="true" /> {p}
            </li>
          ))}
        </ul>
      )}

      {items.length > 0 && (
        <>
          <ol className="img-grid" aria-label="Product photos, in display order">
            {items.map((item, i) => (
              <li
                key={item.key}
                className={[
                  'img-tile',
                  item.primary ? 'is-primary' : '',
                  dragKey === item.key ? 'is-dragging' : '',
                  overKey === item.key && dragKey !== item.key ? 'is-over' : '',
                ].join(' ')}
                draggable={!locked}
                onDragStart={(e) => onTileDragStart(e, item.key)}
                onDragOver={(e) => onTileDragOver(e, item.key)}
                onDrop={(e) => onTileDrop(e, item.key)}
                onDragEnd={endTileDrag}
              >
                <div className="img-tile__media">
                  <img
                    src={item.kind === 'new' ? item.preview : sized(itemSrc(item), 360)}
                    alt={`Photo ${i + 1}${item.primary ? ' (main photo)' : ''}`}
                    draggable={false}
                  />
                  {uploading && item.kind === 'new' && (
                    <span className="img-tile__progress" aria-hidden="true">
                      <span style={{ width: `${progress}%` }} />
                    </span>
                  )}
                </div>

                <span className="img-tile__index" aria-hidden="true">
                  {i + 1}
                </span>
                {!locked && (
                  <span className="img-tile__grip" aria-hidden="true" title="Drag to reorder">
                    <GripVertical size={14} />
                  </span>
                )}
                <div className="img-tile__badges">
                  {item.primary && (
                    <span className="img-badge img-badge--primary">
                      <Star size={11} aria-hidden="true" /> Main
                    </span>
                  )}
                  {item.kind === 'new' && <span className="img-badge img-badge--new">New · {formatBytes(item.file.size)}</span>}
                  {item.kind === 'existing' && item.image.provider === 'local' && (
                    <span className="img-badge" title="Saved on this server (local storage)">
                      Server
                    </span>
                  )}
                </div>

                <div className="img-tile__actions">
                  <button
                    type="button"
                    className={item.primary ? 'is-on' : ''}
                    onClick={() => makePrimary(item.key)}
                    disabled={locked || item.primary}
                    aria-pressed={item.primary}
                    aria-label={item.primary ? `Photo ${i + 1} is the main photo` : `Make photo ${i + 1} the main photo`}
                    title={item.primary ? 'Main photo' : 'Make main photo'}
                  >
                    <Star size={14} />
                  </button>
                  <button type="button" onClick={() => move(i, i - 1)} disabled={locked || i === 0} aria-label={`Move photo ${i + 1} earlier`} title="Move left">
                    <ChevronLeft size={15} />
                  </button>
                  <button
                    type="button"
                    onClick={() => move(i, i + 1)}
                    disabled={locked || i === items.length - 1}
                    aria-label={`Move photo ${i + 1} later`}
                    title="Move right"
                  >
                    <ChevronRight size={15} />
                  </button>
                  <button type="button" onClick={() => startReplace(item.key)} disabled={locked} aria-label={`Replace photo ${i + 1}`} title="Replace">
                    <RefreshCw size={13} />
                  </button>
                  <button
                    type="button"
                    className="img-tile__remove"
                    onClick={() => remove(item.key)}
                    disabled={locked}
                    aria-label={`Remove photo ${i + 1}`}
                    title="Remove"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </li>
            ))}
          </ol>
          <p className="img-manager__note">
            The <Star size={12} aria-label="main" /> main photo shows on product cards and first in the gallery. Drag photos (or use the arrows) to change their order.
          </p>
        </>
      )}

      {uploading && newCount > 0 && (
        <div className="img-upload" role="status" aria-live="polite">
          <div className="img-upload__label">
            <span>
              {progress < 100 ? `Uploading ${newCount} photo${newCount === 1 ? '' : 's'}…` : 'Processing photos…'}
            </span>
            <b>{progress}%</b>
          </div>
          <div className="img-upload__bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
            <span style={{ width: `${progress}%` }} />
          </div>
        </div>
      )}
    </div>
  );
}
