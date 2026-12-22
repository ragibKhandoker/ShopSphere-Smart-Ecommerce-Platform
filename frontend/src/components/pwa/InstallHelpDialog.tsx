import { MoreVertical, PlusSquare, Share, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { InstallPlatform } from '../../pwa/install.ts';

interface Props {
  open: boolean;
  platform: InstallPlatform;
  onClose: () => void;
}

// How to install by hand, for browsers that offer no install prompt (docs/PWA.md): Safari on iPhone / iPad
// (Share > Add to Home Screen), and others through their own menu. The native <dialog> keeps focus inside and
// closes with Escape.
export default function InstallHelpDialog({ open, platform, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      className="confirm-dialog pwa-help"
      aria-labelledby="pwa-help-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="confirm-dialog__box">
        <button type="button" className="pwa-help__close icon-btn" onClick={onClose} aria-label="Close">
          <X size={18} />
        </button>
        <img className="pwa-help__icon" src="/icons/icon-192.png" alt="" width="64" height="64" />
        <h2 id="pwa-help-title">Install ShopSphere</h2>
        <p>Add the shop to your home screen: it opens in its own window, like an app, and loads even on a weak connection.</p>
        {platform === 'ios' ? (
          <ol className="pwa-help__steps">
            <li>
              <span className="pwa-help__num">1</span>
              <span>
                In Safari, tap <strong>Share</strong> <Share size={16} aria-label="the Share button" /> at the bottom (top on iPad).
              </span>
            </li>
            <li>
              <span className="pwa-help__num">2</span>
              <span>
                Scroll down and tap <strong>Add to Home Screen</strong> <PlusSquare size={16} aria-hidden="true" />.
              </span>
            </li>
            <li>
              <span className="pwa-help__num">3</span>
              <span>
                Tap <strong>Add</strong>. ShopSphere appears on your home screen.
              </span>
            </li>
          </ol>
        ) : (
          <ol className="pwa-help__steps">
            <li>
              <span className="pwa-help__num">1</span>
              <span>
                Open your browser’s menu <MoreVertical size={16} aria-label="the menu button" /> (in Chrome, Edge or Samsung Internet).
              </span>
            </li>
            <li>
              <span className="pwa-help__num">2</span>
              <span>
                Choose <strong>Install app</strong>, <strong>Install ShopSphere</strong> or <strong>Add to Home screen</strong>.
              </span>
            </li>
            <li>
              <span className="pwa-help__num">3</span>
              <span>Confirm. Some browsers, such as Firefox on a computer, can’t install sites: there, simply bookmark the shop.</span>
            </li>
          </ol>
        )}
        <div className="confirm-dialog__actions">
          <button type="button" className="btn btn--primary" onClick={onClose} autoFocus>
            Got it
          </button>
        </div>
      </div>
    </dialog>
  );
}
