// What every email has in common: the branded frame, buttons and footer. Table layout with inline styles,
// because many email apps (Gmail, Outlook) ignore <style> blocks and modern CSS.

export const BRAND = 'ShopSphere';
export const VIOLET = '#5B3DF5';
export const ORANGE = '#FF6B35';

export const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export const firstName = (name: string) => name.trim().split(/\s+/)[0] || 'there';

/** Where links lead: the first CLIENT_URL origin. Unset = the local site, or no links in production. */
export const siteUrl = () =>
  (process.env.CLIENT_URL || '').split(',')[0].trim().replace(/\/+$/, '') ||
  (process.env.NODE_ENV === 'production' ? '' : 'http://localhost:5173');

/** Shown at the bottom of every email. The defaults are the ones on the website's footer. */
const support = () => ({
  email: process.env.SUPPORT_EMAIL || 'support@shopsphere.com.bd',
  phone: process.env.SUPPORT_PHONE || '+880 1700-000000',
});

export const heading = (text: string) =>
  `<h1 style="margin:0 0 12px;font-size:22px;line-height:30px;color:#0F172A;">${escapeHtml(text)}</h1>`;

/** A paragraph. `html` is put in as it is: escape anything that came from a person. */
export const paragraph = (html: string) => `<p style="margin:0 0 18px;font-size:15px;line-height:23px;">${html}</p>`;

export const money = (n: number) => `৳${n.toLocaleString('en-IN')}`;
/** "12 January 2027", in Bangladesh. */
export const day = (d: Date) => d.toLocaleDateString('en-GB', { dateStyle: 'long', timeZone: 'Asia/Dhaka' });

/** A button to a page of the site, or nothing when the site's address isn't known. */
export const button = (label: string, path: string) =>
  siteUrl()
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 24px;"><tr><td style="background:${VIOLET};border-radius:10px;">
        <a href="${escapeHtml(siteUrl() + path)}" style="display:inline-block;padding:13px 26px;font-size:15px;font-weight:700;color:#FFFFFF;text-decoration:none;">${escapeHtml(label)}</a>
      </td></tr></table>`
    : '';

/**
 * A second, outlined button. `href` is a full address (a courier's tracking page, already checked to be
 * http(s) when it was saved) or a page of this site; a page of the site is left out when its address isn't known.
 */
export const secondaryButton = (label: string, href: string) => {
  const url = href.startsWith('/') ? (siteUrl() ? siteUrl() + href : '') : href;
  return url
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:-12px 0 24px;"><tr><td style="border:2px solid ${VIOLET};border-radius:10px;">
        <a href="${escapeHtml(url)}" style="display:inline-block;padding:11px 24px;font-size:15px;font-weight:700;color:${VIOLET};text-decoration:none;">${escapeHtml(label)}</a>
      </td></tr></table>`
    : '';
};

/** The same link in the plain-text version. */
export const textLink = (label: string, path: string) => (siteUrl() ? [`${label}: ${siteUrl()}${path}`, ''] : []);

export const signOff = `<p style="margin:0 0 20px;font-size:15px;line-height:23px;">Thank you,<br>The ${BRAND} team</p>`;

/** Ends every plain-text version. */
export const textFooter = () => ['Thank you,', `The ${BRAND} team`, '', `Need help? ${support().email} | ${support().phone}`];

interface LayoutInput {
  preheader: string;
  body: string;
  /** The "never share this code" line: only for emails that contain a code. */
  hasCode?: boolean;
  /** Ends "You received this email because …". */
  reason?: string;
}

export const layout = ({ preheader, body, hasCode = true, reason = `this address was entered on the ${BRAND} sign-up form` }: LayoutInput) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light only">
<title>${BRAND}</title>
<style>@media (max-width:480px){.pad{padding-left:20px!important;padding-right:20px!important}}</style>
</head>
<body style="margin:0;padding:0;background:#EEF1F6;font-family:Ubuntu,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1F2937;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#EEF1F6;padding:32px 12px;">
  <tr><td align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#FFFFFF;border-radius:16px;overflow:hidden;box-shadow:0 8px 24px rgba(15,23,42,0.08);">
      <tr><td style="background:${VIOLET};background-image:linear-gradient(135deg,${VIOLET},#7C5CFF);padding:26px 32px;">
        <table role="presentation" cellpadding="0" cellspacing="0"><tr>
          <td style="width:40px;height:40px;background:#FFFFFF;border-radius:12px;text-align:center;vertical-align:middle;font-size:20px;font-weight:700;color:${VIOLET};">S</td>
          <td style="padding-left:12px;font-size:22px;font-weight:700;color:#FFFFFF;letter-spacing:0.2px;">Shop<span style="color:#FFD2BF;">Sphere</span></td>
        </tr></table>
      </td></tr>
      <tr><td class="pad" style="padding:32px 32px 8px;">${body}</td></tr>
      <tr><td class="pad" style="padding:20px 32px 28px;border-top:1px solid #E5E7EB;font-size:12px;line-height:18px;color:#64748B;">
        ${hasCode ? `${BRAND} will never ask for this code by phone, chat or email. Never share it with anyone, including our staff.<br>` : ''}
        You received this email because ${reason}.<br><br>
        Need help? <a href="mailto:${escapeHtml(support().email)}" style="color:${VIOLET};">${escapeHtml(support().email)}</a> &middot; ${escapeHtml(support().phone)}${siteUrl() ? `<br><a href="${escapeHtml(siteUrl())}" style="color:${VIOLET};">${escapeHtml(siteUrl().replace(/^https?:\/\//, ''))}</a>` : ''}<br><br>
        &copy; ${new Date().getFullYear()} ${BRAND} &middot; Dhaka, Bangladesh
      </td></tr>
    </table>
  </td></tr>
</table>
</body>
</html>`;
