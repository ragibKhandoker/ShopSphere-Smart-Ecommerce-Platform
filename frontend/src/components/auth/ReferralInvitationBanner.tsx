import { Gift, Info, Loader2 } from 'lucide-react';
import type { ReferralInvitation } from '../../hooks/useReferralInvitation.ts';
import { formatPrice } from '../../utils/format.js';
import { rewardText } from '../../utils/referral.ts';

// Above the sign-up form, for visitors who came through a friend's link.
export default function ReferralInvitationBanner({ invitation, onRetry }: { invitation: ReferralInvitation; onRetry: () => void }) {
  if (invitation.status === 'none') return null;
  if (invitation.status === 'checking') {
    return (
      <div className="ref-banner ref-banner--quiet" role="status">
        <Loader2 size={18} className="spin" aria-hidden="true" /> <span>Checking your invitation…</span>
      </div>
    );
  }
  if (invitation.status !== 'valid') {
    const invalid = invitation.status === 'invalid';
    return (
      <div className="ref-banner ref-banner--quiet" role="status">
        <Info size={18} aria-hidden="true" />
        <span>
          {invalid ? 'This invitation link isn’t valid any more. You can still create an account.' : 'We couldn’t check your invitation. '}
          {!invalid && (
            <button type="button" className="acc-link" onClick={onRetry}>
              Try again
            </button>
          )}
        </span>
      </div>
    );
  }
  const { friendReward, couponValidityDays } = invitation.offer;
  return (
    <div className="ref-banner" role="status">
      <span className="ref-banner__icon" aria-hidden="true">
        <Gift size={20} />
      </span>
      <span>
        <strong>A friend invited you!</strong>
        Sign up and get a coupon for {rewardText(friendReward)}
        {friendReward.minPurchase > 0 && `, on an order of ${formatPrice(friendReward.minPurchase)} or more`}. Valid for {couponValidityDays} days.
      </span>
    </div>
  );
}
