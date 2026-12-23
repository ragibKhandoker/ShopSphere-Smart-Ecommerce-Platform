// Emails with a code: sign-up, confirming an address, password reset, two-step sign-in. Sent straight away by their
// controllers, never through the email queue, so a code is never stored.
// Every email has a plain-text twin.
import { BRAND, ORANGE, VIOLET, button, escapeHtml, firstName, layout, siteUrl, textFooter, textLink } from './layout.ts';

const minutes = (n: number) => `${n} ${n === 1 ? 'minute' : 'minutes'}`;

/** The code as six large digit boxes. */
const codeBlock = (otp: string) => {
  const digits = otp
    .split('')
    .map(
      (d) =>
        `<td style="width:44px;height:54px;background:#F3EFFF;border:1px solid #DCD3FF;border-radius:10px;text-align:center;vertical-align:middle;font-size:28px;font-weight:700;color:${VIOLET};font-family:'Courier New',monospace;">${d}</td>`,
    )
    .join('<td style="width:8px;"></td>');
  return `<table role="presentation" cellpadding="0" cellspacing="0" align="center" style="margin:0 auto 22px;"><tr>${digits}</tr></table>`;
};

const expiryNote = (expiresInMinutes: number) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 22px;">
      <tr><td style="background:#FFF1EA;border-left:4px solid ${ORANGE};border-radius:8px;padding:12px 16px;font-size:14px;line-height:21px;color:#7C2D12;">
        This code will expire in <strong>${minutes(expiresInMinutes)}</strong> and can be used only once.
      </td></tr>
    </table>`;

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

  const body = `
    <h1 style="margin:0 0 12px;font-size:22px;line-height:30px;color:#0F172A;">Verify your email address</h1>
    <p style="margin:0 0 8px;font-size:15px;line-height:23px;">Hello ${who},</p>
    <p style="margin:0 0 22px;font-size:15px;line-height:23px;">${roleLine} Your verification code is:</p>
    ${codeBlock(otp)}
    ${expiryNote(expiresInMinutes)}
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
    html: layout({ preheader: 'This email is already registered. Sign in instead.', body, hasCode: false }),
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

/** The 6-digit password reset code (POST /api/v1/auth/forgot-password). */
export const passwordResetCodeEmail = ({ name, otp, expiresInMinutes }: Omit<OtpEmailInput, 'role'>) => {
  const body = `
    <h1 style="margin:0 0 12px;font-size:22px;line-height:30px;color:#0F172A;">Reset your password</h1>
    <p style="margin:0 0 8px;font-size:15px;line-height:23px;">Hello ${escapeHtml(firstName(name))},</p>
    <p style="margin:0 0 22px;font-size:15px;line-height:23px;">We received a request to reset your password. Your password reset verification code is:</p>
    ${codeBlock(otp)}
    ${expiryNote(expiresInMinutes)}
    <p style="margin:0 0 8px;font-size:14px;line-height:21px;color:#475569;">
      <strong style="color:#0F172A;">Didn't request this?</strong> If you did not request a password reset, please ignore this email.
      Your password stays the same unless this code is entered.
    </p>
    <p style="margin:0 0 8px;font-size:14px;line-height:21px;color:#475569;">For security reasons, never share this code with anyone.</p>
    <p style="margin:18px 0 0;font-size:15px;line-height:23px;">Best regards,<br>The ${BRAND} team</p>`;

  return {
    subject: 'Password Reset Verification Code',
    html: layout({
      preheader: `Your password reset code is ${otp}. It expires in ${minutes(expiresInMinutes)}.`,
      body,
      reason: `a password reset was requested for your ${BRAND} account`,
    }),
    text: [
      `Hello ${firstName(name)},`,
      '',
      'We received a request to reset your password.',
      '',
      `Your password reset verification code is: ${otp}`,
      '',
      `This code will expire in ${minutes(expiresInMinutes)}.`,
      'If you did not request a password reset, please ignore this email.',
      'For security reasons, never share this code with anyone.',
      '',
      'Best regards,',
      `The ${BRAND} team`,
    ].join('\n'),
  };
};

/** The 6-digit code that confirms the email address of an existing account. */
export const confirmEmailCodeEmail = ({ name, otp, expiresInMinutes }: Omit<OtpEmailInput, 'role'>) => {
  const body = `
    <h1 style="margin:0 0 12px;font-size:22px;line-height:30px;color:#0F172A;">Confirm your email address</h1>
    <p style="margin:0 0 8px;font-size:15px;line-height:23px;">Hello ${escapeHtml(firstName(name))},</p>
    <p style="margin:0 0 22px;font-size:15px;line-height:23px;">Enter this code on your ${BRAND} account page to confirm that this address is yours:</p>
    ${codeBlock(otp)}
    ${expiryNote(expiresInMinutes)}
    <p style="margin:0 0 8px;font-size:14px;line-height:21px;color:#475569;">
      <strong style="color:#0F172A;">Didn't request this?</strong> Someone may have typed your address by mistake. You can ignore this email.
    </p>
    <p style="margin:18px 0 0;font-size:15px;line-height:23px;">Thank you,<br>The ${BRAND} team</p>`;

  return {
    subject: `${otp} is your ${BRAND} verification code`,
    html: layout({
      preheader: `Your verification code is ${otp}. It expires in ${minutes(expiresInMinutes)}.`,
      body,
      reason: `this address was added to a ${BRAND} account`,
    }),
    text: [
      `Hello ${firstName(name)},`,
      '',
      `Enter this code on your ${BRAND} account page to confirm that this address is yours.`,
      '',
      `Your verification code is: ${otp}`,
      '',
      `This code will expire in ${minutes(expiresInMinutes)} and can be used only once.`,
      "If you didn't request it, you can ignore this email.",
      'Never share this code with anyone.',
      '',
      'Thank you,',
      `The ${BRAND} team`,
    ].join('\n'),
  };
};

interface TwoStepEmailInput extends Omit<OtpEmailInput, 'role'> {
  purpose: 'login' | 'enable' | 'close';
}

/** The 6-digit code of two-step sign-in: to sign in, or to turn it on. */
export const twoStepCodeEmail = ({ name, otp, expiresInMinutes, purpose }: TwoStepEmailInput) => {
  const signingIn = purpose === 'login';
  const closing = purpose === 'close';
  const title = signingIn ? 'Finish signing in' : closing ? 'Confirm closing your account' : 'Turn on two-step sign-in';
  const intro = signingIn
    ? `Enter this code to finish signing in to your ${BRAND} account:`
    : closing
      ? `Enter this code on your ${BRAND} account page to confirm that you want to close your account. Nothing is closed until you enter it:`
      : `Enter this code on your ${BRAND} account page to turn on two-step sign-in. After that, every sign-in takes a code like this one:`;
  const warning = signingIn
    ? 'Someone else may know your password. Do not share this code, and reset your password right away. They can’t get in without the code.'
    : closing
      ? 'Someone is signed in to your account and is trying to close it. Do not share this code, and reset your password right away.'
      : 'Someone is signed in to your account and knows your password. Do not share this code, and reset your password right away.';

  const body = `
    <h1 style="margin:0 0 12px;font-size:22px;line-height:30px;color:#0F172A;">${title}</h1>
    <p style="margin:0 0 8px;font-size:15px;line-height:23px;">Hello ${escapeHtml(firstName(name))},</p>
    <p style="margin:0 0 22px;font-size:15px;line-height:23px;">${intro}</p>
    ${codeBlock(otp)}
    ${expiryNote(expiresInMinutes)}
    <p style="margin:0 0 18px;font-size:14px;line-height:21px;color:#475569;">
      <strong style="color:#0F172A;">Wasn’t you?</strong> ${warning}
    </p>
    ${button('Reset password', '/forgot-password')}
    <p style="margin:0;font-size:15px;line-height:23px;">Thank you,<br>The ${BRAND} team</p>`;

  return {
    subject: signingIn ? 'Your Two-Step Login Verification Code' : closing ? 'Your Account Closing Verification Code' : 'Your Two-Step Sign-In Setup Code',
    html: layout({
      preheader: `Your code is ${otp}. It expires in ${minutes(expiresInMinutes)}.`,
      body,
      reason: signingIn
        ? `a sign-in to your ${BRAND} account is waiting for this code`
        : closing
          ? `a request to close your ${BRAND} account is waiting for this code`
          : `two-step sign-in is being set up on your ${BRAND} account`,
    }),
    text: [
      `Hello ${firstName(name)},`,
      '',
      intro,
      '',
      `Your verification code is: ${otp}`,
      '',
      `This code will expire in ${minutes(expiresInMinutes)} and can be used only once.`,
      '',
      `Wasn't you? ${warning}`,
      '',
      ...textLink('Reset your password', '/forgot-password'),
      ...textFooter(),
    ].join('\n'),
  };
};

/**
 * The code that confirms a cash on delivery order (docs/COD_RISK.md), when no SMS gateway is set up: it goes to the
 * account's email address and names the last digits of the delivery phone it stands for.
 */
export const codOrderCodeEmail = ({ name, otp, expiresInMinutes, orderNumber, phoneMasked }: { name: string; otp: string; expiresInMinutes: number; orderNumber: string; phoneMasked: string }) => {
  const intro = `Enter this code on the page of your order #${orderNumber} to confirm your Cash on Delivery order for the phone number ${phoneMasked}:`;
  const warning = 'Didn’t place this order? Do not share this code. You can cancel the order from your order page.';
  const body = `
    <h1 style="margin:0 0 12px;font-size:22px;line-height:30px;color:#0F172A;">Confirm your Cash on Delivery order</h1>
    <p style="margin:0 0 8px;font-size:15px;line-height:23px;">Hello ${escapeHtml(firstName(name))},</p>
    <p style="margin:0 0 22px;font-size:15px;line-height:23px;">${escapeHtml(intro)}</p>
    ${codeBlock(otp)}
    ${expiryNote(expiresInMinutes)}
    <p style="margin:0 0 18px;font-size:14px;line-height:21px;color:#475569;">${escapeHtml(warning)}</p>
    <p style="margin:0;font-size:15px;line-height:23px;">Thank you,<br>The ${BRAND} team</p>`;
  return {
    subject: `Your code for order #${orderNumber}`,
    html: layout({ preheader: `Your code is ${otp}. It expires in ${minutes(expiresInMinutes)}.`, body, reason: `a Cash on Delivery order on your ${BRAND} account is waiting for this code` }),
    text: [
      `Hello ${firstName(name)},`,
      '',
      intro,
      '',
      `Your verification code is: ${otp}`,
      '',
      `This code will expire in ${minutes(expiresInMinutes)} and can be used only once.`,
      '',
      warning,
      '',
      ...textFooter(),
    ].join('\n'),
  };
};

/** The same code as a text message, for an SMS gateway. */
export const codOrderCodeSms = ({ otp, expiresInMinutes, orderNumber }: { otp: string; expiresInMinutes: number; orderNumber: string }) =>
  `${BRAND}: ${otp} is your code to confirm Cash on Delivery order #${orderNumber}. It expires in ${minutes(expiresInMinutes)}. Never share it.`;
