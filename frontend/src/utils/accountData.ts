import type { ClosureReason, DataExportFormat, DataExportStatus, DeletionEvent, DeletionStatus, DeletionStep } from '../types/accountData.ts';

// Words for the data download and account closing pages (docs/ACCOUNT_DATA.md).

export const CLOSURE_PHRASE = 'DELETE MY ACCOUNT';

export const EXPORT_FORMATS: { value: DataExportFormat; label: string; description: string }[] = [
  { value: 'json', label: 'JSON', description: 'One file, easy to read by other apps and services.' },
  { value: 'csv', label: 'CSV', description: 'Tables for Excel or Google Sheets, in a ZIP file.' },
  { value: 'zip', label: 'ZIP', description: 'Everything: the JSON file and the CSV tables together.' },
];

export const FORMAT_LABELS: Record<DataExportFormat, string> = { json: 'JSON', csv: 'CSV', zip: 'ZIP' };

export const EXPORT_STATUS_LABELS: Record<DataExportStatus, string> = {
  pending: 'Waiting',
  processing: 'Preparing',
  completed: 'Ready',
  failed: 'Failed',
  expired: 'Expired',
};

export const EXPORT_CATEGORIES = [
  'Profile and contact details',
  'Saved delivery addresses',
  'Orders, packages and their tracking',
  'Payments and refunds (no card details: orders are cash on delivery)',
  'Wishlist, recent searches, followed shops and back-in-stock requests',
  'Your reviews and messages with shops',
  'Notifications and coupons',
  'Security: two-step sign-in and signed-in devices',
  'Newsletter and privacy choices',
];

/** Why an export failed, for its owner. */
export const exportFailure = (code: string | null) =>
  code === 'EXPORT_TOO_LARGE'
    ? 'Your data is too large for one file. Please contact support and we’ll send it another way.'
    : 'Something went wrong while preparing your file. Please request a new one.';

export const CLOSURE_REASONS: { value: ClosureReason; label: string }[] = [
  { value: 'not_using', label: 'I don’t use ShopSphere any more' },
  { value: 'other_account', label: 'I have another account' },
  { value: 'privacy', label: 'Privacy concerns' },
  { value: 'too_many_emails', label: 'Too many emails or notifications' },
  { value: 'bad_experience', label: 'I had a bad experience' },
  { value: 'other', label: 'Something else' },
];

export const DELETION_STATUS_LABELS: Record<DeletionStatus, string> = {
  pending: 'Grace period',
  processing: 'Deleting',
  completed: 'Deleted',
  cancelled: 'Cancelled',
  failed: 'Failed',
};

export const DELETION_STEP_LABELS: Record<DeletionStep, string> = {
  sessions: 'Sessions and devices',
  security: 'Security codes and links',
  shopping: 'Wishlist, searches, follows, coupons, newsletter',
  reviews: 'Reviews (ratings recalculated)',
  messages: 'Conversations closed',
  notifications: 'Notifications',
  exports: 'Data downloads',
  store: 'Shop page and photos',
  orders: 'Phone numbers and notes removed from orders',
  emails: 'Email history',
  profile: 'Profile anonymized',
};

export const deletionEventText = (e: DeletionEvent) => {
  switch (e.type) {
    case 'requested':
      return 'The account owner closed the account';
    case 'reminder_sent':
      return 'Reminder email queued';
    case 'cancelled':
      return 'The owner signed in and cancelled the deletion';
    case 'started':
      return 'Deletion started';
    case 'step_done':
      return `${e.step ? DELETION_STEP_LABELS[e.step] : 'Step'} done${e.detail && e.detail !== '0' ? ` (${e.detail} records)` : ''}`;
    case 'completed':
      return 'Deletion completed';
    case 'failed':
      return `Failed at “${e.step ? DELETION_STEP_LABELS[e.step] : 'a step'}”${e.detail ? ` (${e.detail})` : ''}`;
    case 'retried':
      return `Retried by ${e.adminName ?? 'an admin'}`;
    default:
      return e.type;
  }
};

export const formatBytes = (n: number | null) => {
  if (n === null) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
};

/** Whole days from now until `iso`, at least 0. */
export const daysUntil = (iso: string, now = Date.now()) => Math.max(0, Math.ceil((new Date(iso).getTime() - now) / 86_400_000));
