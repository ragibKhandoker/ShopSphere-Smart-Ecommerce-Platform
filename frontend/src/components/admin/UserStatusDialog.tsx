import { useEffect, useState } from 'react';
import { adminUserApi } from '../../api/adminUserApi.ts';
import { useShop } from '../../context/ShopContext.tsx';
import type { AdminUser, AdminUserDetail, AdminUserStats } from '../../types/adminUser.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import ConfirmDialog from '../common/ConfirmDialog.tsx';

export interface StatusChange {
  user: Pick<AdminUser, 'id' | 'name' | 'email'>;
  action: 'block' | 'unblock' | 'remove';
}

interface UserStatusDialogProps {
  change: StatusChange | null;
  onClose: () => void;
  /** After the server changed it: the account as it is now, and the new totals. */
  onDone: (user: AdminUserDetail, stats: AdminUserStats) => void;
  /** After the account was removed. */
  onRemoved: (stats: AdminUserStats) => void;
}

const MAX_REASON = 300;

const TEXT = {
  block: {
    title: 'Block this user?',
    message:
      'They’re signed out on every device right away and can’t sign in or use their account until you unblock them. Their orders and data are kept, and their email can’t be used for a new account.',
    confirm: 'Block user',
    done: 'User blocked',
    failed: 'Couldn’t block the user',
  },
  unblock: {
    title: 'Unblock this user?',
    message: 'They can sign in again. They stay signed out until they do: earlier sessions aren’t brought back.',
    confirm: 'Unblock user',
    done: 'User unblocked',
    failed: 'Couldn’t unblock the user',
  },
  remove: {
    title: 'Remove this user for good?',
    message:
      'Their profile, addresses, reviews, wishlist and coupons are deleted, and a seller’s shop and products are taken down. This can’t be undone. Past orders are kept for the records. The same email can then register again as a new user.',
    confirm: 'Remove user',
    done: 'User removed',
    failed: 'Couldn’t remove the user',
  },
} as const;

// "Block / unblock / remove this user?", with who it is, so the admin is sure it's the right account.
// Blocking takes an optional reason that only admins see.
export default function UserStatusDialog({ change, onClose, onDone, onRemoved }: UserStatusDialogProps) {
  const { notify } = useShop();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (change) {
      setReason('');
      setError('');
    }
  }, [change]);

  const action = change?.action ?? 'block';
  const block = action === 'block';
  const text = TEXT[action];

  const confirm = async () => {
    if (!change || busy) return;
    setBusy(true);
    setError('');
    try {
      if (action === 'remove') {
        const res = await adminUserApi.remove(change.user.id);
        notify(res.message, res.completed ? { title: text.done, variant: 'success' } : { title: 'Removal not finished', variant: 'info' });
        onRemoved(res.stats);
      } else {
        const res = block ? await adminUserApi.block(change.user.id, reason.trim()) : await adminUserApi.unblock(change.user.id);
        notify(res.message, { title: text.done, variant: 'success' });
        onDone(res.user, res.stats);
      }
      onClose();
    } catch (err) {
      const problem = readApiError(err);
      if (problem.fields?.reason) setError(problem.fields.reason);
      else {
        notify(problem.message, { title: text.failed, variant: 'error' });
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <ConfirmDialog
      open={Boolean(change)}
      tone={action === 'unblock' ? 'primary' : 'danger'}
      title={text.title}
      message={text.message}
      confirmLabel={text.confirm}
      busy={busy}
      onConfirm={confirm}
      onCancel={() => !busy && onClose()}
    >
      {change && (
        <div className="usr-confirm">
          <p className="usr-confirm__who">
            <strong>{change.user.name}</strong>
            <span>{change.user.email}</span>
          </p>
          {block && (
            <label className="pf-field confirm-dialog__field">
              <span className="pf-field__label">Reason (optional, only admins see it)</span>
              <textarea
                rows={3}
                maxLength={MAX_REASON}
                value={reason}
                disabled={busy}
                onChange={(e) => {
                  setReason(e.target.value);
                  setError('');
                }}
                placeholder="e.g. Repeated fake orders"
              />
              <span className="usr-confirm__count">
                {reason.length}/{MAX_REASON}
              </span>
              {error && <span className="field__error">{error}</span>}
            </label>
          )}
        </div>
      )}
    </ConfirmDialog>
  );
}
