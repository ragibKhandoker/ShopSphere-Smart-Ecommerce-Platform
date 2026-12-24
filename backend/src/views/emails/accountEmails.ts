import { TOUR_LINK } from '../../config/onboardingConfig.ts';
import { BRAND, VIOLET, button, day, escapeHtml, firstName, heading, layout, money, paragraph, secondaryButton, signOff, textFooter, textLink } from './layout.ts';

// Emails about the account itself: the welcome, and security alerts.

export interface WelcomeData {
  name: string;
  /** Sellers are told what comes next for their shop. */
  seller?: boolean;
  /** Empty while the shop isn't set up. */
  shopName?: string;
  coupon?: WelcomeCoupon;
}

export interface WelcomeCoupon {
  code: string;
  percent: number;
  maxDiscount: number;
  minPurchase: number;
  expiresAt: Date;
}

const couponFacts = (c: WelcomeCoupon): [label: string, value: string][] => [
  ['Discount', `${c.percent}% OFF`],
  ['Maximum discount', money(c.maxDiscount)],
  ['Minimum purchase', c.minPurchase ? money(c.minPurchase) : 'None'],
  ['Valid until', day(c.expiresAt)],
];
const COUPON_TERMS =
  'Enter the code at checkout. It works once and only on your account. The minimum purchase is counted before delivery.';

const couponBlock = (c: WelcomeCoupon) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 14px;border:2px dashed #C9BCFF;border-radius:14px;background:#F8F6FF;">
  <tr><td align="center" style="padding:22px 16px 6px;font-size:13px;line-height:18px;color:#64748B;">Your welcome coupon</td></tr>
  <tr><td align="center" style="padding:0 12px;font-size:24px;line-height:32px;font-weight:700;letter-spacing:1px;color:${VIOLET};font-family:'Courier New',monospace;word-break:break-word;">${escapeHtml(c.code)}</td></tr>
  <tr><td style="padding:14px 24px 18px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">
    ${couponFacts(c)
      .map(
        ([label, value]) => `<tr>
      <td style="padding:5px 0;font-size:14px;line-height:20px;color:#64748B;">${escapeHtml(label)}</td>
      <td align="right" style="padding:5px 0;font-size:14px;line-height:20px;font-weight:700;color:#0F172A;">${escapeHtml(value)}</td>
    </tr>`,
      )
      .join('\n')}
  </table></td></tr>
</table>
<p style="margin:0 0 22px;font-size:13px;line-height:20px;color:#64748B;">${escapeHtml(COUPON_TERMS)}</p>`;

const couponText = (c: WelcomeCoupon) => [
  `Your welcome coupon: ${c.code}`,
  ...couponFacts(c).map(([label, value]) => `${label}: ${value}`),
  '',
  COUPON_TERMS,
  '',
];

export const welcomeEmail = ({ name, shopName, seller = Boolean(shopName), coupon }: WelcomeData) => {
  const intro = `Thank you for joining ${BRAND}. Your account is ready: save products to your wishlist, check out faster and follow every order from one place.`;
  const shop = shopName
    ? `Our team is reviewing ${shopName}. You can complete your store profile in the Seller Center meanwhile, and add products as soon as the shop is approved.`
    : seller
      ? 'To start selling, set up your shop in the Seller Center: its name and what you sell. Our team reviews it, and you can add products as soon as it is approved.'
      : '';
  const gift = coupon ? `As a special welcome gift, here is an exclusive ${coupon.percent}% discount to start shopping with.` : '';
  const [label, path] = shopName ? ['Open Seller Center', '/seller'] : seller ? ['Set up your shop', '/seller/shop'] : [coupon ? 'Shop Now' : 'Start Shopping', '/shop'];
  return {
    subject: coupon
      ? `Welcome to ${BRAND}! Enjoy Your Exclusive ${coupon.percent}% Discount`
      : `Welcome to ${BRAND} – Happy Shopping!`,
    html: layout({
      preheader: coupon ? `${coupon.percent}% off with code ${coupon.code}, until ${day(coupon.expiresAt)}.` : 'Your account is ready.',
      hasCode: false,
      reason: `you created a ${BRAND} account`,
      body: [
        heading(`Welcome to ${BRAND}, ${firstName(name)}!`),
        paragraph(intro),
        shop && paragraph(escapeHtml(shop)),
        gift && paragraph(escapeHtml(gift)),
        coupon ? couponBlock(coupon) : '',
        button(label, path),
        seller ? '' : secondaryButton('Take the site tour', TOUR_LINK.customer),
        signOff,
      ].join('\n'),
    }),
    text: [
      `Hello ${firstName(name)},`,
      '',
      intro,
      '',
      ...(shop ? [shop, ''] : []),
      ...(coupon ? [gift, '', ...couponText(coupon)] : []),
      ...textLink(label, path),
      ...(seller ? [] : textLink('Take the site tour', TOUR_LINK.customer)),
      ...textFooter(),
    ].join('\n'),
  };
};

const SELLER_STEPS = [
  'Complete your store profile: logo, description and contact details',
  'Add your first product with photos, a price and stock',
  'Watch for new orders in the Seller Center',
];

/** Sent when the shop is approved for the first time, not at sign-up. */
export const sellerWelcomeEmail = ({ name, shopName }: { name: string; shopName: string }) => {
  const intro = `Congratulations on joining ${BRAND} as a seller! ${shopName} is approved and open. Let’s get it ready to welcome customers:`;
  return {
    subject: `Welcome to ${BRAND} Seller Community! 🎉`,
    html: layout({
      preheader: `${shopName} is approved. Here is how to start.`,
      hasCode: false,
      reason: `your shop on ${BRAND} was approved`,
      body: [
        heading(`Welcome to the Seller Community, ${firstName(name)}!`),
        paragraph(escapeHtml(intro)),
        `<ol style="margin:0 0 22px;padding-left:22px;font-size:15px;line-height:25px;">${SELLER_STEPS.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}</ol>`,
        button('Start the seller tour', TOUR_LINK.seller),
        secondaryButton('Complete your store profile', '/seller/shop'),
        signOff,
      ].join('\n'),
    }),
    text: [
      `Hello ${firstName(name)},`,
      '',
      intro,
      '',
      ...SELLER_STEPS.map((s, i) => `${i + 1}. ${s}`),
      '',
      ...textLink('Start the seller tour', TOUR_LINK.seller),
      ...textLink('Complete your store profile', '/seller/shop'),
      ...textFooter(),
    ].join('\n'),
  };
};

export type SecurityEvent = 'password_reset' | 'password_changed' | 'password_set' | 'email_changed' | 'google_linked' | 'two_factor_enabled' | 'two_factor_disabled' | 'sign_in_paused' | 'new_device';

/** Can be switched off under "Security alerts". Everything else about how somebody signs in is always reported. */
const OPTIONAL_SECURITY_EVENTS: readonly SecurityEvent[] = ['new_device', 'two_factor_enabled'];
export const isMandatorySecurityEvent = (event: string | undefined) => !OPTIONAL_SECURITY_EVENTS.includes(event as SecurityEvent);

export interface SecurityAlertData {
  name: string;
  event: SecurityEvent;
  at: Date;
  /** email_changed: the new address, partly hidden. */
  newEmail?: string;
  /** sign_in_paused: how many wrong passwords, and for how long. */
  attempts?: number;
  minutes?: number;
  /** new_device. `ip` and `location` are '' when unknown. */
  device?: { browser: string; os: string; type: 'desktop' | 'mobile' | 'tablet'; ip: string; location: string };
}

interface EventText {
  title: string;
  text: (d: SecurityAlertData) => string;
  /** What to do if it wasn't them, and the button for it, when the usual ones don't fit. */
  advice?: string;
  link?: [label: string, path: string];
}

const EVENTS: Record<SecurityEvent, EventText> = {
  password_reset: {
    title: `Your ${BRAND} password was changed`,
    text: () => 'Your password was reset with a code sent to this address. Every device that was signed in has been signed out.',
  },
  password_changed: {
    title: `Your ${BRAND} password was changed`,
    text: () => 'Your password was changed from your account page. Your other devices have been signed out.',
  },
  password_set: {
    title: `A password was added to your ${BRAND} account`,
    text: () => 'You can now sign in with your email and this password as well as with Google.',
  },
  email_changed: {
    title: `Your ${BRAND} email address was changed`,
    text: ({ newEmail }) =>
      `Your account now uses ${newEmail || 'another address'}. Order updates and password reset codes go there from now on, not to this address.`,
  },
  google_linked: {
    title: `Google sign-in was added to your ${BRAND} account`,
    text: () => 'You can now sign in to your account with the Google account that uses this email address.',
  },
  two_factor_enabled: {
    title: `Two-step sign-in is on for your ${BRAND} account`,
    text: () => 'From now on, signing in also takes a 6-digit code that we send to this address.',
  },
  two_factor_disabled: {
    title: `Two-step sign-in was turned off for your ${BRAND} account`,
    text: () => 'Signing in no longer takes a code from this address: your password is enough.',
  },
  sign_in_paused: {
    title: 'Security Alert: Your Account Sign-in Has Been Temporarily Paused',
    text: ({ attempts, minutes }) =>
      `We detected ${attempts} incorrect password attempts in a row, so signing in with a password is paused for ${minutes} minutes. Nobody got in.`,
    advice: 'Someone may be guessing your password: choose a new, strong one. A password reset also ends the pause right away.',
  },
  new_device: {
    title: 'Security Alert: New Device Sign-in Detected',
    text: () => 'We detected a successful sign-in to your account from a new device. If this was you, no action is required.',
    advice: 'Change your password right away: that signs every other device out. Then revoke the device you don’t recognise.',
    link: ['Review account security', '/account/security'],
  },
};

const factsOf = ({ device }: SecurityAlertData, when: string): [label: string, value: string][] => [
  ...(device
    ? ([
        ['Device', `${device.os} (${device.type})`],
        ['Browser', device.browser],
        ['Location', device.location ? `${device.location} (approximate)` : 'Unavailable'],
        ['IP address', device.ip || 'Unavailable'],
      ] satisfies [string, string][])
    : []),
  ['When', when],
];

/** Tells the owner about a change to how their account is reached, in case it wasn't them. */
export const securityAlertEmail = (data: SecurityAlertData) => {
  const { title, text, advice: ownAdvice, link: ownLink } = EVENTS[data.event];
  const what = text(data);
  const when = `${data.at.toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Asia/Dhaka' })} (Bangladesh time)`;
  // After an email change, a password reset code would go to the new address: only support can help.
  const canReset = data.event !== 'email_changed';
  const usualAdvice = canReset
    ? 'Secure your email account first, then reset your password and contact our support team.'
    : 'Contact our support team straight away, and change the password of this email account.';
  const advice = ownAdvice ?? usualAdvice;
  const link = ownLink ?? (canReset ? (['Reset password', '/forgot-password'] as const) : null);
  const facts = factsOf(data, when);

  return {
    subject: title,
    html: layout({
      preheader: `${what} If this wasn't you, act now.`,
      hasCode: false,
      reason: data.event === 'new_device' ? `of a sign-in to your ${BRAND} account` : `of a security change on your ${BRAND} account`,
      body: `${heading(title)}
${paragraph(`Hello ${escapeHtml(firstName(data.name))},`)}
${paragraph(escapeHtml(what))}
${paragraph(facts.map(([label, value]) => `<strong>${label}:</strong> ${escapeHtml(value)}`).join('<br>'))}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 22px;">
  <tr><td style="background:#FEF2F2;border-left:4px solid #DC2626;border-radius:8px;padding:12px 16px;font-size:14px;line-height:21px;color:#7F1D1D;">
    <strong>Wasn't you?</strong> ${escapeHtml(advice)}
  </td></tr>
</table>
${link ? button(...link) : ''}
${signOff}`,
    }),
    text: [
      `Hello ${firstName(data.name)},`,
      '',
      what,
      ...facts.map(([label, value]) => `${label}: ${value}`),
      '',
      `Wasn't you? ${advice}`,
      '',
      ...(link ? textLink(...link) : []),
      ...textFooter(),
    ].join('\n'),
  };
};
