import { Check, Copy, Link2, Loader2, Mail, Send, Share2 } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { referralApi } from '../../api/referralApi.ts';
import { useAuth } from '../../context/AuthContext.jsx';
import { useShop } from '../../context/ShopContext.tsx';
import type { ReferralDashboard, ReferralLimit } from '../../types/referral.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { copyText } from '../../utils/clipboard.ts';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const LIMIT_TEXT = 'You have reached your daily referral invitation limit. Please try again tomorrow.';

interface InviteFriendFormProps {
  dashboard: ReferralDashboard;
  onSent: (limit: ReferralLimit) => void;
  /** The numbers on the page may be older than the server's. */
  onStale: () => void;
}

// One friend at a time by email, or the link itself to share anywhere.
export default function InviteFriendForm({ dashboard, onSent, onStale }: InviteFriendFormProps) {
  const { user } = useAuth();
  const { notify } = useShop();
  const { limit, program, code } = dashboard;
  // Without its own address configured the server sends only the path.
  const link = new URL(dashboard.link, window.location.origin).href;
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const used = limit.remaining === 0;
  const blocked = used || !program.enabled;

  const refuse = (message: string) => {
    setError(message);
    input.current?.focus();
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || blocked) return;
    const to = email.trim();
    if (!to) return refuse('Enter your friend’s email address');
    if (!EMAIL_RE.test(to)) return refuse('Please enter a valid email address');
    if (to.toLowerCase() === user?.email) return refuse('That’s your own email address. Enter a friend’s.');
    setBusy(true);
    setError('');
    try {
      const res = await referralApi.invite(to);
      notify(`We’re emailing your invitation to ${to}.`, { title: 'Invitation sent!', variant: 'success' });
      setEmail('');
      onSent(res.limit);
    } catch (err) {
      const { message, fields } = readApiError(err);
      refuse(fields.email ?? message);
      onStale();
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (!(await copyText(link))) return notify('Couldn’t copy automatically. Please select the link and copy it.', { variant: 'warning' });
    notify('Referral link copied');
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1800);
  };
  // Closing the phone's share sheet is an error too: nothing to say about it.
  const share = () => navigator.share({ title: 'Join me on ShopSphere', text: 'Sign up through my link and get a discount coupon!', url: link }).catch(() => {});

  const hint = !program.enabled ? 'Inviting friends is paused right now. Please check back later.' : used ? LIMIT_TEXT : '';
  return (
    <div className="ref-invite">
      <form onSubmit={submit} noValidate>
        <label htmlFor="friend-email">Your friend’s email address</label>
        <div className="ref-invite__row">
          <span className="ref-invite__field">
            <Mail size={17} aria-hidden="true" />
            <input
              ref={input}
              id="friend-email"
              type="email"
              inputMode="email"
              autoComplete="off"
              placeholder="friend@example.com"
              maxLength={254}
              value={email}
              disabled={blocked}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? 'friend-email-error' : 'invite-limit'}
              onChange={(e) => {
                setEmail(e.target.value);
                setError('');
              }}
            />
          </span>
          <button type="submit" className="btn btn--primary" disabled={busy || blocked}>
            {busy ? <Loader2 size={17} className="spin" aria-hidden="true" /> : <Send size={17} aria-hidden="true" />}
            {busy ? 'Sending…' : 'Send Referral Invitation'}
          </button>
        </div>
        {error && !hint && (
          <p id="friend-email-error" className="field__error" role="alert">
            {error}
          </p>
        )}
        {hint && (
          <p className="ref-invite__notice" role="status">
            {hint}
          </p>
        )}
      </form>

      <div id="invite-limit" className="ref-limit">
        <span>
          <strong>{limit.remaining}</strong> of {limit.daily} invitations left today
        </span>
        <span className="ref-limit__bar" aria-hidden="true">
          <span style={{ width: `${Math.min(100, (limit.usedToday / limit.daily) * 100)}%` }} />
        </span>
        <small>Starts again at midnight (Bangladesh time)</small>
      </div>

      {program.enabled && (
        <div className="ref-link">
          <p id="ref-link-label">
            <Link2 size={16} aria-hidden="true" /> Or share your personal link
          </p>
          <div className="ref-link__row">
            <input readOnly value={link} aria-labelledby="ref-link-label" onFocus={(e) => e.target.select()} />
            <button type="button" className="btn btn--ghost" onClick={copy}>
              {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />} {copied ? 'Copied' : 'Copy link'}
            </button>
            {'share' in navigator && (
              <button type="button" className="btn btn--ghost" onClick={share}>
                <Share2 size={16} aria-hidden="true" /> Share
              </button>
            )}
          </div>
          <small>
            Your referral code: <code>{code}</code>
          </small>
        </div>
      )}
    </div>
  );
}
