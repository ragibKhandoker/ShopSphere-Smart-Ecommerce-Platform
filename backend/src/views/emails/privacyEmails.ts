import { BRAND, button, escapeHtml, firstName, heading, layout, paragraph, signOff, textFooter, textLink } from './layout.ts';

// Emails about the account's data: a download being made, ready or failed, and closing the account
// (services/dataExports.ts, services/accountClosure.ts, docs/ACCOUNT_DATA.md).
//
// None of them carries a password, a code or a download token. The download link opens the account page,
// where the owner has to be signed in: a forwarded email gives nobody the data.

const when = (d: Date) => `${new Date(d).toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Asia/Dhaka' })} (Bangladesh time)`;
const dayOf = (d: Date) => new Date(d).toLocaleDateString('en-GB', { dateStyle: 'long', timeZone: 'Asia/Dhaka' });

const FORMAT_LABELS: Record<string, string> = { json: 'JSON', csv: 'CSV (ZIP)', zip: 'ZIP (JSON and CSV)' };
const PRIVACY_PAGE = '/account/privacy';

const notice = (html: string, tone: 'info' | 'warning' = 'info') => {
  const [bg, border, color] = tone === 'warning' ? ['#FFF7ED', '#EA580C', '#7C2D12'] : ['#F5F3FF', '#5B3DF5', '#312E81'];
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 22px;">
  <tr><td style="background:${bg};border-left:4px solid ${border};border-radius:8px;padding:12px 16px;font-size:14px;line-height:21px;color:${color};">${html}</td></tr>
</table>`;
};

interface Built {
  subject: string;
  preheader: string;
  reason: string;
  title: string;
  name: string;
  lines: string[];
  facts?: [string, string][];
  box?: { text: string; tone?: 'info' | 'warning' };
  link?: [label: string, path: string];
}

const build = ({ subject, preheader, reason, title, name, lines, facts = [], box, link }: Built) => ({
  subject,
  html: layout({
    preheader,
    hasCode: false,
    reason,
    body: [
      heading(title),
      paragraph(`Hello ${escapeHtml(firstName(name))},`),
      ...lines.map((l) => paragraph(escapeHtml(l))),
      facts.length ? paragraph(facts.map(([label, value]) => `<strong>${escapeHtml(label)}:</strong> ${escapeHtml(value)}`).join('<br>')) : '',
      box ? notice(escapeHtml(box.text), box.tone) : '',
      link ? button(...link) : '',
      signOff,
    ].join('\n'),
  }),
  text: [
    `Hello ${firstName(name)},`,
    '',
    ...lines.flatMap((l) => [l, '']),
    ...facts.map(([label, value]) => `${label}: ${value}`),
    ...(facts.length ? [''] : []),
    ...(box ? [box.text, ''] : []),
    ...(link ? textLink(...link) : []),
    ...textFooter(),
  ].join('\n'),
});

// ---------- Data export ----------

export interface DataExportEmailData {
  name: string;
  format: string;
  requestedAt: Date;
  /** Ready: until when it can be downloaded. */
  expiresAt?: Date;
}

export const dataExportRequestedEmail = ({ name, format, requestedAt }: DataExportEmailData) =>
  build({
    subject: 'Your Data Export Request Has Been Received',
    preheader: 'We’re preparing a copy of your account data.',
    reason: `a copy of your ${BRAND} account data was requested`,
    title: 'We’re preparing your data',
    name,
    lines: [`We received your request for a copy of your ${BRAND} account data. We’ll email you again as soon as it is ready to download, usually within a few minutes.`],
    facts: [
      ['Format', FORMAT_LABELS[format] ?? format],
      ['Requested', when(requestedAt)],
    ],
    box: { text: 'Didn’t ask for this? Change your password now: someone may be signed in to your account.', tone: 'warning' },
    link: ['Review account security', '/account/security'],
  });

export const dataExportReadyEmail = ({ name, format, requestedAt, expiresAt }: DataExportEmailData) =>
  build({
    subject: 'Your Account Data Is Ready',
    preheader: expiresAt ? `Download it before ${dayOf(expiresAt)}.` : 'Your download is ready.',
    reason: `a copy of your ${BRAND} account data was requested`,
    title: 'Your data is ready to download',
    name,
    lines: [
      'The copy of your account data you asked for is ready. Sign in and open Privacy & data in your account to download it.',
      'For your security the file can only be downloaded while you are signed in, and it is deleted automatically after the download period.',
    ],
    facts: [
      ['Format', FORMAT_LABELS[format] ?? format],
      ['Requested', when(requestedAt)],
      ...(expiresAt ? ([['Available until', when(expiresAt)]] as [string, string][]) : []),
    ],
    link: ['Download my data', PRIVACY_PAGE],
  });

export const dataExportFailedEmail = ({ name, format, requestedAt }: DataExportEmailData) =>
  build({
    subject: 'Your Data Export Could Not Be Completed',
    preheader: 'Please request a new copy of your data.',
    reason: `a copy of your ${BRAND} account data was requested`,
    title: 'We couldn’t prepare your data',
    name,
    lines: ['Something went wrong while preparing the copy of your account data. Nothing about your account has changed.', 'Please request a new copy from your account. If it fails again, contact our support team.'],
    facts: [
      ['Format', FORMAT_LABELS[format] ?? format],
      ['Requested', when(requestedAt)],
    ],
    link: ['Try again', PRIVACY_PAGE],
  });

// ---------- Account closure ----------

export interface ClosureEmailData {
  name: string;
  requestedAt: Date;
  scheduledAt: Date;
  graceDays: number;
}

export const closureRequestedEmail = ({ name, requestedAt, scheduledAt, graceDays }: ClosureEmailData) =>
  build({
    subject: 'Your Account Closure Request Has Been Received',
    preheader: `Your account will be deleted on ${dayOf(scheduledAt)}. You can still cancel.`,
    reason: `your ${BRAND} account is being closed`,
    title: 'Your account is scheduled for deletion',
    name,
    lines: [
      `We received your request to close your ${BRAND} account. You have been signed out everywhere, and nobody can sign in to the account while it waits to be deleted.`,
      graceDays
        ? `Changed your mind? Until the deletion date, sign in with your email and password (or Google) and choose “Cancel account deletion”. Your account comes back exactly as it was.`
        : 'Your account will be deleted shortly.',
    ],
    facts: [
      ['Requested', when(requestedAt)],
      ['Scheduled deletion', when(scheduledAt)],
      ...(graceDays ? ([['Grace period', `${graceDays} ${graceDays === 1 ? 'day' : 'days'}`]] as [string, string][]) : []),
    ],
    box: {
      text: 'Order and payment records are kept, with your name and address only as printed on each order, for accounting and legal reasons. Everything else is deleted or anonymized.',
    },
    ...(graceDays ? { link: ['Sign in to cancel', '/login'] as [string, string] } : {}),
  });

export const closureReminderEmail = ({ name, scheduledAt }: ClosureEmailData) =>
  build({
    subject: 'Your Account Is Scheduled for Deletion',
    preheader: `Your account will be deleted on ${dayOf(scheduledAt)}.`,
    reason: `your ${BRAND} account is being closed`,
    title: 'Your account will be deleted soon',
    name,
    lines: [
      `This is a reminder that your ${BRAND} account will be permanently deleted on ${dayOf(scheduledAt)}.`,
      'If you want to keep it, sign in before then and choose “Cancel account deletion”. After the deletion this is no longer possible.',
    ],
    facts: [['Scheduled deletion', when(scheduledAt)]],
    box: { text: 'If you want to close your account, there is nothing you need to do.' },
    link: ['Sign in to cancel', '/login'],
  });

export const closureCompletedEmail = ({ name, requestedAt }: ClosureEmailData) =>
  build({
    subject: 'Your Account Has Been Closed',
    preheader: 'Your account and its personal data have been deleted.',
    reason: `you closed your ${BRAND} account`,
    title: 'Your account has been closed',
    name,
    lines: [
      `Your ${BRAND} account has been closed as you asked on ${dayOf(requestedAt)}. Your profile, addresses, wishlist, reviews, messages, notifications and sign-in details have been deleted or anonymized.`,
      'As we told you, records of your orders and payments are kept for accounting and legal reasons. They are no longer linked to a profile.',
      'This is the last email we send to this address about the account. You are welcome to create a new account at any time.',
    ],
  });

export const closureCancelledEmail = ({ name }: ClosureEmailData) =>
  build({
    subject: 'Your Account Closure Request Has Been Cancelled',
    preheader: 'Your account is active again.',
    reason: `the closure of your ${BRAND} account was cancelled`,
    title: 'Your account is active again',
    name,
    lines: ['You cancelled the closure of your account. Nothing was deleted: you can sign in and use your account as before.'],
    box: { text: 'Didn’t cancel it yourself? Someone may know your password: reset it now.', tone: 'warning' },
    link: ['Sign in', '/login'],
  });
