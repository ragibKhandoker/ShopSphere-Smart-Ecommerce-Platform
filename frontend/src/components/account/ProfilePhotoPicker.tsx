import { Camera, Loader2, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { accountApi } from '../../api/accountApi.ts';
import { useAuth } from '../../context/AuthContext.jsx';
import { useShop } from '../../context/ShopContext.tsx';
import { readApiError } from '../../utils/accountValidation.ts';
import { PHOTO_ACCEPT, prepareProfilePhoto } from '../../utils/profilePhoto.ts';
import ConfirmDialog from '../common/ConfirmDialog.tsx';
import Avatar from './Avatar.tsx';

// Profile picture with "Change photo" / "Remove" actions. A chosen picture is cropped and shrunk in
// the browser and shown as a preview; "Save photo" uploads it (PUT /api/v1/users/profile/photo).
export default function ProfilePhotoPicker({ onSaved }: { onSaved?: () => void }) {
  const { user, updateUser } = useAuth();
  const { notify } = useShop();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<'prepare' | 'upload' | 'remove' | null>(null);
  const [preview, setPreview] = useState<{ image: Blob; url: string } | null>(null);
  const [error, setError] = useState('');
  const [confirmRemove, setConfirmRemove] = useState(false);

  // Free the preview's memory once it is saved, replaced or dropped.
  useEffect(() => {
    if (preview) return () => URL.revokeObjectURL(preview.url);
  }, [preview]);

  if (!user) return null;

  const pick = () => {
    setError('');
    inputRef.current?.click();
  };

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // so choosing the same file again still triggers a change
    if (!file) return;

    setBusy('prepare');
    setError('');
    try {
      const image = await prepareProfilePhoto(file);
      setPreview({ image, url: URL.createObjectURL(image) });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'This image could not be used.');
    } finally {
      setBusy(null);
    }
  };

  const upload = async () => {
    if (!preview) return;
    setBusy('upload');
    setError('');
    try {
      const res = await accountApi.uploadPhoto(preview.image);
      updateUser(res.user);
      setPreview(null);
      notify('Your new profile picture is saved.', { title: 'Profile picture updated' });
      onSaved?.();
    } catch (err) {
      setError(readApiError(err).message);
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    setBusy('remove');
    setError('');
    try {
      const res = await accountApi.removePhoto();
      updateUser(res.user);
      notify('Your initials are shown instead.', { title: 'Profile picture removed', variant: 'info' });
    } catch (err) {
      setError(readApiError(err).message);
    } finally {
      setBusy(null);
      setConfirmRemove(false);
    }
  };

  return (
    <div className="photo-picker">
      <div className={`photo-picker__frame ${busy === 'upload' ? 'is-busy' : ''}`}>
        <Avatar user={preview ? { name: user.name, avatar: preview.url } : user} size={96} />
        <button
          type="button"
          className="photo-picker__badge"
          onClick={pick}
          disabled={Boolean(busy)}
          aria-label="Change profile picture"
          title="Change profile picture"
        >
          <Camera size={16} />
        </button>
        {busy === 'upload' && (
          <span className="photo-picker__overlay" aria-hidden="true">
            <Loader2 size={24} className="spin" />
          </span>
        )}
      </div>

      <strong>{user.name}</strong>
      <small>{user.email}</small>

      <div className="photo-picker__actions">
        {preview ? (
          <>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setPreview(null)} disabled={Boolean(busy)}>
              Cancel
            </button>
            <button type="button" className="btn btn--primary btn--sm photo-picker__save" onClick={upload} disabled={Boolean(busy)}>
              Save photo
            </button>
          </>
        ) : (
          <button type="button" className="btn btn--ghost btn--sm" onClick={pick} disabled={Boolean(busy)}>
            <Camera size={15} /> {user.avatar ? 'Change photo' : 'Choose photo'}
          </button>
        )}
        {user.avatar && !preview && (
          <button
            type="button"
            className="photo-picker__remove"
            onClick={() => setConfirmRemove(true)}
            disabled={Boolean(busy)}
            aria-label="Remove profile picture"
            title="Remove photo"
          >
            <Trash2 size={16} />
          </button>
        )}
      </div>

      {error ? (
        <p className="photo-picker__error" role="alert">
          {error}
        </p>
      ) : (
        <p className="photo-picker__hint">
          {busy === 'upload' ? 'Uploading…' : preview ? 'This is a preview. Save it to keep it.' : 'JPG, PNG or WebP, up to 10 MB'}
        </p>
      )}

      <input
        ref={inputRef}
        type="file"
        accept={PHOTO_ACCEPT}
        onChange={onFile}
        hidden
        aria-hidden="true"
        tabIndex={-1}
      />

      <ConfirmDialog
        open={confirmRemove}
        title="Remove profile picture?"
        message="Your initials will be shown instead. You can upload a new photo at any time."
        confirmLabel="Remove photo"
        busy={busy === 'remove'}
        onConfirm={remove}
        onCancel={() => setConfirmRemove(false)}
      />
    </div>
  );
}
