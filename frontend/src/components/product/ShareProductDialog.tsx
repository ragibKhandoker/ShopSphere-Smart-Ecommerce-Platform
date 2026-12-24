import { Check, Copy, ImageOff, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type MouseEvent } from 'react';
import { useShop } from '../../context/ShopContext.tsx';
import { copyText } from '../../utils/clipboard.ts';
import { formatPrice } from '../../utils/format.js';
import { fixedImg } from '../../utils/image.js';
import type { ProductShare, ShareableProduct, SharePlatform } from '../../utils/productShare.ts';
import ShareIcon from './ShareIcon.tsx';

const PLATFORMS: { id: SharePlatform; name: string }[] = [
  { id: 'facebook', name: 'Facebook' },
  { id: 'whatsapp', name: 'WhatsApp' },
  { id: 'x', name: 'X' },
  { id: 'telegram', name: 'Telegram' },
  { id: 'email', name: 'Email' },
];

const POPUP = { width: 640, height: 680 };

/** A small window over the shop. false: the browser blocked it. */
const openPopup = (url: string) => {
  const left = Math.round(window.screenX + (window.outerWidth - POPUP.width) / 2);
  const top = Math.round(window.screenY + (window.outerHeight - POPUP.height) / 2);
  // Without "noopener", which would hide whether it opened; the other site is cut off from this page right after.
  const popup = window.open(url, '_blank', `popup,width=${POPUP.width},height=${POPUP.height},left=${left},top=${top}`);
  if (!popup) return false;
  popup.opener = null;
  return true;
};

interface ShareProductDialogProps {
  product: ShareableProduct;
  share: ProductShare;
  onClose: () => void;
}

// Where to share a product; open while it is rendered. The native <dialog> keeps keyboard focus inside, closes with
// Escape and gives the focus back to the button that opened it.
export default function ShareProductDialog({ product, share, onClose }: ShareProductDialogProps) {
  const { notify } = useShop();
  const dialog = useRef<HTMLDialogElement>(null);
  const linkField = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const [noPhoto, setNoPhoto] = useState(!product.image);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
    return () => clearTimeout(timer.current);
  }, []);

  // The page behind doesn't scroll, and doesn't jump sideways as its scrollbar goes.
  useEffect(() => {
    const { style, clientWidth } = document.documentElement;
    style.paddingRight = `${window.innerWidth - clientWidth}px`;
    style.overflow = 'hidden';
    return () => {
      style.paddingRight = '';
      style.overflow = '';
    };
  }, []);

  const close = () => dialog.current?.close();

  // Each choice is an ordinary link, so it works whatever the browser allows: phones open the app, and a blocked
  // window becomes a new tab.
  const onShare = (e: MouseEvent<HTMLAnchorElement>, { id, name }: (typeof PLATFORMS)[number]) => {
    if (id === 'email') {
      // A page can't know whether the device has an email app.
      notify('Opening your email app. If nothing opens, copy the link instead.', { variant: 'info' });
      return;
    }
    if (e.ctrlKey || e.metaKey || e.shiftKey || window.matchMedia('(pointer: coarse)').matches) return;
    if (openPopup(share.links[id])) e.preventDefault();
    else notify(`Your browser blocked the pop-up, so ${name} opens in a new tab.`, { variant: 'info' });
  };

  const onCopy = async () => {
    const ok = await copyText(share.url, dialog.current ?? undefined);
    setCopied(ok);
    setCopyFailed(!ok);
    clearTimeout(timer.current);
    if (ok) {
      notify('Product link copied successfully!');
      timer.current = setTimeout(() => setCopied(false), 2000);
    } else {
      linkField.current?.focus();
      linkField.current?.select();
    }
  };

  return (
    <dialog
      ref={dialog}
      className="confirm-dialog share-dialog"
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(e) => e.target === e.currentTarget && close()}
    >
      <div className="qa-dialog__box">
        <div className="qa-dialog__head">
          <div>
            <h2 id={titleId}>Share this product</h2>
            <div className="qa-dialog__subtitle">Send it to your friends and family</div>
          </div>
          <button type="button" className="qa-dialog__close" onClick={close} aria-label="Close" title="Close">
            <X size={18} />
          </button>
        </div>

        <div className="share-dialog__product">
          {noPhoto ? (
            <span className="share-dialog__nophoto" aria-hidden="true">
              <ImageOff size={22} />
            </span>
          ) : (
            <img {...fixedImg(product.image, 64)} alt="" onError={() => setNoPhoto(true)} />
          )}
          <div>
            <strong>{product.title}</strong>
            <span>{formatPrice(product.price)}</span>
          </div>
        </div>

        <ul className="share-dialog__platforms">
          {PLATFORMS.map((platform) => (
            <li key={platform.id}>
              <a
                href={share.links[platform.id]}
                className={`share-option share-option--${platform.id}`}
                title={platform.id === 'email' ? 'Share by email' : `Share on ${platform.name}`}
                onClick={(e) => onShare(e, platform)}
                {...(platform.id !== 'email' && { target: '_blank', rel: 'noopener noreferrer' })}
              >
                <span className="share-option__icon">
                  <ShareIcon platform={platform.id} />
                </span>
                {platform.name}
              </a>
            </li>
          ))}
        </ul>

        <div>
          <div className="share-dialog__copy">
            <input
              ref={linkField}
              type="text"
              readOnly
              value={share.url}
              aria-label="Product link"
              onFocus={(e) => e.currentTarget.select()}
            />
            <button type="button" className={`btn btn--primary ${copied ? 'is-copied' : ''}`} onClick={onCopy} title="Copy the product link">
              {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
              {copied ? 'Copied' : 'Copy link'}
            </button>
          </div>
          {/* In here too: screen readers don't hear messages from outside an open dialog. */}
          <span className="share-dialog__status" role="status">
            {copied ? 'Product link copied successfully!' : ''}
          </span>
          {copyFailed && (
            <p className="share-dialog__error" role="alert">
              Your browser didn’t allow copying. The link is selected: copy it with Ctrl+C, or press and hold it on a phone.
            </p>
          )}
        </div>
      </div>
    </dialog>
  );
}
