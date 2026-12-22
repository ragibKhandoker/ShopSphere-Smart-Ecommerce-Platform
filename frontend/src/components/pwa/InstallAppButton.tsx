import { CheckCircle2, Download } from 'lucide-react';
import { useState } from 'react';
import { useShop } from '../../context/ShopContext.tsx';
import { promptInstall } from '../../pwa/install.ts';
import { useInstall } from '../../pwa/usePwa.ts';
import InstallHelpDialog from './InstallHelpDialog.tsx';

interface Props {
  /** menu: a row of the account menu; footer: a link-style button in the footer; button: a regular button. */
  variant?: 'menu' | 'footer' | 'button';
  /** Shown once installed (only where it helps, e.g. the footer). */
  showInstalled?: boolean;
  onDone?: () => void;
}

// Install app (docs/PWA.md). Opens the browser's own install prompt where there is one; on iPhone / iPad it explains
// Share > Add to Home Screen. Running as the installed app, it shows nothing (or "App installed"). It never shows a
// button that does nothing: without a prompt it opens the instructions.
export default function InstallAppButton({ variant = 'button', showInstalled = false, onDone }: Props) {
  const { canPrompt, installed, platform, manualOnly } = useInstall();
  const { notify } = useShop();
  const [help, setHelp] = useState(false);

  if (installed) {
    return showInstalled ? (
      <span className={`pwa-installed pwa-installed--${variant}`}>
        <CheckCircle2 size={16} aria-hidden="true" /> ShopSphere app installed
      </span>
    ) : null;
  }
  // A browser that can't install and has nothing to explain (desktop Safari / Firefox): only in the footer.
  if (!canPrompt && !manualOnly && variant !== 'footer') return null;

  const install = async () => {
    if (!canPrompt) {
      setHelp(true);
      return;
    }
    const outcome = await promptInstall();
    if (outcome === 'accepted') notify('ShopSphere is being added to your device.', { title: 'App installed', variant: 'success' });
    if (outcome === 'unavailable') setHelp(true);
    onDone?.();
  };

  const cls = variant === 'menu' ? 'pwa-install pwa-install--menu' : variant === 'footer' ? 'footer-cookie-btn pwa-install--footer' : 'btn btn--primary pwa-install';
  return (
    <>
      <button type="button" className={cls} onClick={install} role={variant === 'menu' ? 'menuitem' : undefined} aria-haspopup={canPrompt ? undefined : 'dialog'}>
        {variant !== 'footer' && <Download size={16} aria-hidden="true" />}
        Install app
      </button>
      <InstallHelpDialog open={help} platform={platform} onClose={() => setHelp(false)} />
    </>
  );
}
