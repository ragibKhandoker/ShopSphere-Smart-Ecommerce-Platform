import { ImagePlus, RotateCcw, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type DragEvent } from 'react';
import { sized } from '../../utils/image.js';
import { ACCEPT_ATTR, checkFiles, formatBytes } from '../../utils/productImages.ts';

interface BrandPhotoFieldProps {
  kind: 'logo' | 'banner';
  /** The picture the brand has now; '' for none. */
  saved: string;
  file: File | null;
  removed: boolean;
  maxBytes: number;
  error?: string;
  disabled: boolean;
  /** `problem`: why the picked file can't be used; nothing else changes then. */
  onChange: (change: { file: File | null; removed: boolean; problem?: string }) => void;
}

const TEXT = {
  logo: { label: 'Logo', tip: 'A square picture of at least 400×400 px looks best. It is shown whole, on white.' },
  banner: { label: 'Banner', tip: 'A wide picture of at least 1600×400 px looks best. Its edges may be cut off.' },
};

/** Choosing, dropping, removing and undoing the logo or the banner of a brand. Saved with the form. */
export default function BrandPhotoField({ kind, saved, file, removed, maxBytes, error, disabled, onChange }: BrandPhotoFieldProps) {
  const input = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState('');
  const [dragging, setDragging] = useState(false);
  const { label, tip } = TEXT[kind];

  useEffect(() => {
    if (!file) {
      setPreview('');
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const pick = (files: FileList | null) => {
    const picked = files?.[0];
    if (!picked) return;
    const { errors } = checkFiles([picked], [], { maxImages: 1, maxBytes });
    onChange(errors.length ? { file, removed, problem: errors[0] } : { file: picked, removed: false });
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (!disabled) pick(e.dataTransfer.files);
  };

  const current = removed ? '' : saved;
  const shown = file ? preview : current && sized(current, kind === 'logo' ? 256 : 800);

  return (
    <div data-field={kind} role="group" aria-label={label}>
      <div
        className={`cat-form__image brand-photo brand-photo--${kind} ${dragging ? 'is-active' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        {shown ? (
          <img src={shown} alt={file ? `New ${kind}` : `Current ${kind}`} />
        ) : (
          <span className="brand-photo__empty" aria-hidden="true">
            <ImagePlus size={26} />
          </span>
        )}
        <div>
          <p>{file ? file.name : current ? `Current ${kind}` : `No ${kind} yet`}</p>
          <small>
            JPG, PNG or WEBP, up to {formatBytes(maxBytes)}. {tip}
          </small>
          <div className="cat-form__image-actions">
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => input.current?.click()} disabled={disabled}>
              <ImagePlus size={15} aria-hidden="true" /> {file || current ? `Change ${kind}` : `Choose a ${kind}`}
            </button>
            {(file || removed) && (
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => onChange({ file: null, removed: false })} disabled={disabled}>
                <RotateCcw size={14} aria-hidden="true" /> Undo
              </button>
            )}
            {!file && current && (
              <button
                type="button"
                className="btn btn--ghost btn--sm admin-table__cancel"
                onClick={() => onChange({ file: null, removed: true })}
                disabled={disabled}
              >
                <Trash2 size={14} aria-hidden="true" /> Remove
              </button>
            )}
          </div>
        </div>
        <input
          ref={input}
          type="file"
          accept={ACCEPT_ATTR}
          aria-label={`${label} file`}
          hidden
          onChange={(e) => {
            pick(e.target.files);
            e.target.value = ''; // the same file can be picked again
          }}
        />
      </div>
      {error && (
        <p className="field__error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
