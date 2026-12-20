import { CheckCircle2, Clock3, MailCheck, ShoppingBag, UserCheck, XCircle, type LucideIcon } from 'lucide-react';
import type { ReferralStatus } from '../../types/referral.ts';
import { REFERRAL_STATUS_LABELS } from '../../utils/referral.ts';

const ICONS: Record<ReferralStatus, LucideIcon> = {
  invited: MailCheck,
  registered: UserCheck,
  pending_purchase: ShoppingBag,
  completed: CheckCircle2,
  expired: Clock3,
  cancelled: XCircle,
};

export default function ReferralStatusBadge({ status }: { status: ReferralStatus }) {
  const Icon = ICONS[status];
  return (
    <span className={`ref-status ref-status--${status}`}>
      <Icon size={13} aria-hidden="true" /> {REFERRAL_STATUS_LABELS[status]}
    </span>
  );
}
