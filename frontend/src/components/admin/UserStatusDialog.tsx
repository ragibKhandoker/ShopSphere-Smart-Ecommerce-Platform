import { useEffect, useState } from 'react';
import { adminUserApi } from '../../api/adminUserApi.ts';
import { useShop } from '../../context/ShopContext.tsx';
import type { AdminUser, AdminUserDetail, AdminUserStats } from '../../types/adminUser.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import ConfirmDialog from '../common/ConfirmDialog.tsx';

export interface StatusChange {
  user: Pick<AdminUser, 'id' | 'name' | 'email'>;
  action: 'block' | 'unblock';
}

interface UserStatusDialogProps {
  change: StatusChange | null;
  onClose: () => void;
  /** After the server changed it: the account as it is now, and the new totals. */
  onDone: (user: AdminUserDetail, stats: AdminUserStats) => void;
}

const MAX_REASON = 300;

// "Block this user?" / "Unblock this user?", with who it is, so the admin is sure it's the right account.
// Blocking takes an optional reason that only admins see.
export default function UserStatusDialog({ change, onClose, onDone }: UserStatusDialogProps) {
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

  const block = change?.action === 'block';

  const confirm = async () => {
    if (!change || busy) return;
    setBusy(true);
    setError('');
    try {
      const res = block ? await adminUserApi.block(change.user.id, reason.trim()) : await adminUserApi.unblock(change.user.id);
      notify(res.message, { title: block ? 'User blocked' : 'User unblocked', variant: 'success' });
      onDone(res.user, res.stats);
      onClose();
    } catch (err) {
      const problem = readApiError(err);
      if (problem.fields?.reason) setError(problem.fields.reason);
      else {
        notify(problem.message, { title: block ? 'Couldn’t block the user' : 'Couldn’t unblock the user', variant: 'error' });
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <ConfirmDialog
      open={Boolean(change)}
      tone={block ? 'danger' : 'primary'}
      title={block ? 'Block this user?' : 'Unblock this user?'}
      message={
        block
          ? 'They’re signed out on every device right away and can’t sign in or use their account until you unblock them. Their orders and data are kept.'
          : 'They can sign in again. They stay signed out until they do: earlier sessions aren’t brought back.'
      }
      confirmLabel={block ? 'Block user' : 'Unblock user'}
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
