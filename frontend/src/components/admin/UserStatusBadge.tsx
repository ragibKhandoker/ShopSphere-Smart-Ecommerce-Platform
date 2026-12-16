import type { AccountStatus } from '../../types/adminUser.ts';
import { STATUS_LABELS } from '../../utils/adminUsers.ts';

/** Active / Blocked, in words as well as colour. */
export default function UserStatusBadge({ status }: { status: AccountStatus }) {
  return (
    <span className={`usr-badge usr-badge--${status}`}>
      <span className="usr-badge__dot" aria-hidden="true" />
      {STATUS_LABELS[status]}
    </span>
  );
}
