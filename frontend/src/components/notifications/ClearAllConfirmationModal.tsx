import ConfirmDialog from '../common/ConfirmDialog.tsx';

interface ClearAllConfirmationModalProps {
  open: boolean;
  /** All of this account's notifications, also those the filters hide. */
  total: number;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/** Nothing is deleted until the user confirms here. */
export default function ClearAllConfirmationModal({ open, total, busy, onCancel, onConfirm }: ClearAllConfirmationModalProps) {
  const count = `${total} ${total === 1 ? 'notification' : 'notifications'}`;
  return (
    <ConfirmDialog
      open={open}
      title="Clear your notification history?"
      message={`This removes all ${count} from your notification history, read and unread, including those the current filters hide. Your orders, payments and account are not affected. This can’t be undone.`}
      confirmLabel="Clear all"
      busy={busy}
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  );
}
