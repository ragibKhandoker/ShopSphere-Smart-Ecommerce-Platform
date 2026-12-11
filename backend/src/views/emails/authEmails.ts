// Email "views" for sign-up. Table layout with inline styles, because many email apps
// (Gmail, Outlook) ignore <style> blocks and modern CSS. Every email has a plain-text twin.

const BRAND = 'ShopSphere';
const VIOLET = '#5B3DF5';
const ORANGE = '#FF6B35';

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const minutes = (n: number) => `${n} ${n === 1 ? 'minute' : 'minutes'}`;

const firstName = (name: string) => name.trim().split(/\s+/)[0] || 'there';

/** First CLIENT_URL origin, for links back to the site (empty when unset). */
const siteUrl = () => (process.env.CLIENT_URL || '').split(',')[0].trim().replace(/\/+$/, '');

const layout = ({ preheader, body }: { preheader: string; body: string }) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light only">
<title>${BRAND}</title>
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
      <tr><td style="padding:32px 32px 8px;">${body}</td></tr>
      <tr><td style="padding:20px 32px 28px;border-top:1px solid #E5E7EB;font-size:12px;line-height:18px;color:#64748B;">
        ${BRAND} will never ask for this code by phone, chat or email. Never share it with anyone, including our staff.<br>
        You received this email because this address was entered on the ${BRAND} sign-up form.<br><br>
        &copy; ${new Date().getFullYear()} ${BRAND} &middot; Dhaka, Bangladesh
      </td></tr>
    </table>
  </td></tr>
</table>
</body>
</html>`;

interface OtpEmailInput {
  name: string;
  otp: string;
  expiresInMinutes: number;
  role: 'customer' | 'seller';
}

/** The 6-digit sign-up code. */
export const verificationCodeEmail = ({ name, otp, expiresInMinutes, role }: OtpEmailInput) => {
  const who = escapeHtml(firstName(name));
  const roleLine =
    role === 'seller'
      ? 'Thank you for opening a seller account. Once your email is verified, our team will review your shop.'
      : 'Thank you for registering with our platform. One quick step and your account is ready.';
  const digits = otp
    .split('')
    .map(
      (d) =>
        `<td style="width:44px;height:54px;background:#F3EFFF;border:1px solid #DCD3FF;border-radius:10px;text-align:center;vertical-align:middle;font-size:28px;font-weight:700;color:${VIOLET};font-family:'Courier New',monospace;">${d}</td>`,
    )
    .join('<td style="width:8px;"></td>');

  const body = `
    <h1 style="margin:0 0 12px;font-size:22px;line-height:30px;color:#0F172A;">Verify your email address</h1>
    <p style="margin:0 0 8px;font-size:15px;line-height:23px;">Hello ${who},</p>
    <p style="margin:0 0 22px;font-size:15px;line-height:23px;">${roleLine} Your verification code is:</p>
    <table role="presentation" cellpadding="0" cellspacing="0" align="center" style="margin:0 auto 22px;"><tr>${digits}</tr></table>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 22px;">
      <tr><td style="background:#FFF1EA;border-left:4px solid ${ORANGE};border-radius:8px;padding:12px 16px;font-size:14px;line-height:21px;color:#7C2D12;">
        This code will expire in <strong>${minutes(expiresInMinutes)}</strong> and can be used only once.
      </td></tr>
    </table>
    <p style="margin:0 0 8px;font-size:14px;line-height:21px;color:#475569;">
      <strong style="color:#0F172A;">Didn't request this?</strong> If you did not try to register, please ignore this email.
      No account will be created without this code.
    </p>
    <p style="margin:18px 0 0;font-size:15px;line-height:23px;">Thank you,<br>The ${BRAND} team</p>`;

  return {
    subject: `${otp} is your ${BRAND} verification code`,
    html: layout({ preheader: `Your verification code is ${otp}. It expires in ${minutes(expiresInMinutes)}.`, body }),
    text: [
      `Hello ${firstName(name)},`,
      '',
      role === 'seller' ? 'Thank you for opening a seller account on ShopSphere.' : 'Thank you for registering with ShopSphere.',
      '',
      `Your verification code is: ${otp}`,
      '',
      `This code will expire in ${minutes(expiresInMinutes)} and can be used only once.`,
      'If you did not request this registration, please ignore this email.',
      'Never share this code with anyone.',
      '',
      `Thank you,`,
      `The ${BRAND} team`,
    ].join('\n'),
  };
};

/**
 * Sent instead of a code when someone signs up with an email that already has an account.
 * The sign-up form replies the same way in both cases, so only the inbox owner learns this.
 */
export const accountExistsEmail = ({ name }: { name: string }) => {
  const url = siteUrl();
  const loginLink = url ? `${url}/login` : '';
  const body = `
    <h1 style="margin:0 0 12px;font-size:22px;line-height:30px;color:#0F172A;">You already have an account</h1>
    <p style="margin:0 0 8px;font-size:15px;line-height:23px;">Hello ${escapeHtml(firstName(name))},</p>
    <p style="margin:0 0 20px;font-size:15px;line-height:23px;">
      Someone, hopefully you, just tried to create a new ${BRAND} account with this email address.
      This email is already registered, so no new account was created and there is no code to enter.
    </p>
    ${
      loginLink
        ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 22px;"><tr><td style="background:${VIOLET};border-radius:10px;">
        <a href="${escapeHtml(loginLink)}" style="display:inline-block;padding:13px 26px;font-size:15px;font-weight:700;color:#FFFFFF;text-decoration:none;">Sign in to ${BRAND}</a>
      </td></tr></table>`
        : ''
    }
    <p style="margin:0 0 8px;font-size:14px;line-height:21px;color:#475569;">
      If this wasn't you, you can ignore this email. Your account and password have not changed.
    </p>
    <p style="margin:18px 0 0;font-size:15px;line-height:23px;">Thank you,<br>The ${BRAND} team</p>`;

  return {
    subject: `You already have a ${BRAND} account`,
    html: layout({ preheader: 'This email is already registered. Sign in instead.', body }),
    text: [
      `Hello ${firstName(name)},`,
      '',
      `Someone just tried to create a new ${BRAND} account with this email address.`,
      'This email is already registered, so no new account was created and there is no code to enter.',
      loginLink ? `Sign in here: ${loginLink}` : 'Please sign in with your existing account instead.',
      '',
      "If this wasn't you, you can ignore this email. Your account and password have not changed.",
      '',
      `The ${BRAND} team`,
    ].join('\n'),
  };
};
