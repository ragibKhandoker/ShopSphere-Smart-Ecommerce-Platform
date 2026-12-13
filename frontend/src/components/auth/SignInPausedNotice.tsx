import { Clock3 } from 'lucide-react';
import { useEffect, type ReactNode } from 'react';
import useNow from '../../hooks/useNow.ts';
import { clock } from '../../utils/otpDisplay.ts';

interface SignInPausedNoticeProps {
  /** Epoch ms, in this browser's clock. */
  until: number;
  onEnd: () => void;
  /** Another way in, e.g. resetting the password. */
  children?: ReactNode;
}

// Sign-in page: too many wrong passwords. Counts down to when the password can be tried again.
export default function SignInPausedNotice({ until, onEnd, children }: SignInPausedNoticeProps) {
  const left = until - useNow();
  const over = left <= 0;

  useEffect(() => {
    if (over) onEnd();
  }, [over, onEnd]);

  return (
    <div className="form-alert signin-paused">
      <Clock3 size={20} aria-hidden="true" />
      <div>
        {/* Only this is read out: the clock would be announced every second. */}
        <p role="alert">
          <strong>Sign-in paused</strong>
          Your sign-in has been temporarily paused because of too many unsuccessful password attempts.
        </p>
        <p>
          Try again in{' '}
          <span className="signin-paused__clock" role="timer" aria-live="off">
            {clock(left)}
          </span>
          {children}
        </p>
      </div>
    </div>
  );
}
