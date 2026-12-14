import { ImagePlus, Loader2, Trash2 } from 'lucide-react';
import { useRef, useState, type ChangeEvent } from 'react';
import { sellerApi } from '../../api/sellerApi.ts';
import { useShop } from '../../context/ShopContext.tsx';
import type { SellerInfo } from '../../types/account.ts';
import type { ShopPhoto } from '../../types/seller.ts';
import { PHOTO_ACCEPT } from '../../utils/profilePhoto.ts';
import { prepareShopPhoto } from '../../utils/shopPhoto.ts';
import ConfirmDialog from '../common/ConfirmDialog.tsx';

const TEXT: Record<ShopPhoto, { name: string; hint: string }> = {
  logo: { name: 'Logo', hint: 'Square, at least 100×100 pixels' },
  banner: { name: 'Banner', hint: 'Wide, about 1600×400 pixels' },
};

interface ShopPhotoPickerProps {
  photo: ShopPhoto;
  /** Its URL, '' when there is none. */
  url: string;
  onSaved: (seller: SellerInfo) => void;
}

/** Chooses, replaces or removes the shop's logo or banner. Saved at once; the preview above shows it. */
export default function ShopPhotoPicker({ photo, url, onSaved }: ShopPhotoPickerProps) {
  const { notify } = useShop();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const { name, hint } = TEXT[photo];

  const save = async (change: () => ReturnType<typeof sellerApi.removeShopPhoto>) => {
    setBusy(true);
    setError('');
    try {
      const res = await change();
      onSaved(res.seller);
      notify(res.message);
    } catch (err) {
      // An ApiError, or why the picture can't be used.
      setError(err instanceof Error ? err.message : 'This image could not be used. Please try another one.');
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  };

  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // so choosing the same file again still triggers a change
    if (file) save(async () => sellerApi.saveShopPhoto(photo, await prepareShopPhoto(photo, file)));
  };

  return (
    <div className="shop-photo">
      <div>
        <strong>{name}</strong>
        <small>{hint}. JPG, PNG or WebP.</small>
      </div>
      <div className="shop-photo__actions">
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => input.current?.click()} disabled={busy}>
          {busy ? <Loader2 size={15} className="spin" aria-hidden="true" /> : <ImagePlus size={15} aria-hidden="true" />}
          {busy ? 'Saving…' : `${url ? 'Change' : 'Add'} ${photo}`}
        </button>
        {url && (
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setConfirming(true)} disabled={busy} aria-label={`Remove the ${photo}`}>
            <Trash2 size={15} aria-hidden="true" /> Remove
          </button>
        )}
      </div>
      {error && (
        <p className="field__error" role="alert">
          {error}
        </p>
      )}
      <input ref={input} type="file" accept={PHOTO_ACCEPT} onChange={onFile} hidden aria-label={`Choose a ${photo}`} />
      <ConfirmDialog
        open={confirming}
        title={`Remove the ${photo}?`}
        message={photo === 'logo' ? 'The first letter of your shop’s name is shown instead.' : 'Your store page shows a plain background instead.'}
        confirmLabel="Remove"
        busy={busy}
        onConfirm={() => save(() => sellerApi.removeShopPhoto(photo))}
        onCancel={() => setConfirming(false)}
      />
    </div>
  );
}
