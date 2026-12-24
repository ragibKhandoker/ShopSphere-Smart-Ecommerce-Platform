import { useEffect, useState } from 'react';
import { referralApi } from '../../api/referralApi.ts';
import { useShop } from '../../context/ShopContext.tsx';
import type { AdminReferral } from '../../types/referral.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { FLAG_HINTS, FLAG_LABELS } from '../../utils/referral.ts';
import ConfirmDialog from '../common/ConfirmDialog.tsx';

export interface ReferralReview {
  referral: AdminReferral;
  action: 'approve' | 'cancel';
}

interface ReferralReviewDialogProps {
  review: ReferralReview | null;
  onClose: () => void;
  onDone: () => void;
}

// "Nothing wrong" or "cancel it", with what made it look suspicious.
export default function ReferralReviewDialog({ review, onClose, onDone }: ReferralReviewDialogProps) {
  const { notify } = useShop();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => setNote(''), [review]);

  const cancel = review?.action === 'cancel';
  const confirm = async () => {
    if (!review || busy) return;
    setBusy(true);
    try {
      const { message } = await referralApi.review(review.referral.id, { action: review.action, ...(note.trim() && { note: note.trim() }) });
      notify(message, { title: 'Referral updated', variant: 'success' });
    } catch (err) {
      notify(readApiError(err).message, { title: 'Couldn’t update the referral', variant: 'error' });
    } finally {
      setBusy(false);
      onClose();
      onDone();
    }
  };

  const r = review?.referral;
  return (
    <ConfirmDialog
      open={Boolean(review)}
      tone={cancel ? 'danger' : 'primary'}
      title={cancel ? 'Cancel this referral?' : 'Mark as reviewed?'}
      message={
        cancel
          ? 'It stops for good, and coupons from it that weren’t used are switched off. Both accounts stay as they are.'
          : 'It is no longer listed as suspicious. The referral and its coupons stay as they are.'
      }
      confirmLabel={cancel ? 'Cancel referral' : 'Mark as reviewed'}
      cancelLabel="Back"
      busy={busy}
      onConfirm={confirm}
      onCancel={onClose}
    >
      {r && (
        <div className="usr-confirm">
          <p className="usr-confirm__who">
            <strong>{r.referrer?.name ?? 'Deleted account'}</strong>
            <span>invited {r.email ?? 'a deleted account'}</span>
          </p>
          {r.flags.length > 0 && (
            <ul className="ref-flag-list">
              {r.flags.map((f) => (
                <li key={f}>
                  <b>{FLAG_LABELS[f]}</b> {FLAG_HINTS[f]}
                </li>
              ))}
            </ul>
          )}
          <label className="pf-field confirm-dialog__field">
            <span className="pf-field__label">Note (optional, only admins see it)</span>
            <textarea rows={2} maxLength={300} value={note} disabled={busy} onChange={(e) => setNote(e.target.value.replace(/\n/g, ' '))} />
          </label>
        </div>
      )}
    </ConfirmDialog>
  );
}
