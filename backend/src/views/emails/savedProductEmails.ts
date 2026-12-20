import { BRAND, button, escapeHtml, firstName, heading, layout, money, paragraph, secondaryButton, siteUrl, textFooter, textLink } from './layout.ts';
import { SETTINGS_PATH } from './noticeEmails.ts';
import { photoUrl } from './stockEmails.ts';

// To a customer: a product in their cart or wishlist got cheaper or runs low (services/customerAlerts.ts,
// docs/CUSTOMER_ALERTS.md).

interface SavedProductEmailData {
  name: string;
  /** For the check right before sending (services/emailHooks.ts). */
  userId: string;
  savedIn: 'cart' | 'wishlist';
  productId: string;
  title: string;
  image: string;
}

export interface PriceDropEmailData extends SavedProductEmailData {
  previousPrice: number;
  currentPrice: number;
  discountPercentage: number;
}

export interface SavedLowStockEmailData extends SavedProductEmailData {
  stock: number;
}

const THANKS = `Thank you for shopping with ${BRAND}!`;

interface Parts {
  data: SavedProductEmailData;
  subject: string;
  preheader: string;
  title: string;
  news: string;
  tag: { text: string; background: string; color: string };
  /** HTML under the product's name. */
  details: string;
  textDetails: string[];
  next: string;
  action: string;
}

const savedProductEmail = ({ data, subject, preheader, title, news, tag, details, textDetails, next, action }: Parts) => {
  const page = `/product/${data.productId}`;
  const hello = data.name ? `Hello ${firstName(data.name)},` : 'Hello,';
  const photo = photoUrl(data.image);
  const link = siteUrl() ? escapeHtml(siteUrl() + page) : '';
  const linked = (html: string) => (link ? `<a href="${link}" style="color:#0F172A;text-decoration:none;">${html}</a>` : html);
  return {
    subject,
    html: layout({
      preheader,
      hasCode: false,
      reason: `this product is in your ${data.savedIn} on ${BRAND}. You can switch these alerts off in your account, under Notification settings`,
      body: [
        heading(title),
        paragraph(escapeHtml(hello)),
        paragraph(escapeHtml(news)),
        `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 22px;border:1px solid #E5E7EB;border-radius:14px;">
  <tr><td align="center" style="padding:22px 20px;">
    ${photo ? linked(`<img src="${escapeHtml(photo)}" alt="${escapeHtml(data.title)}" width="220" style="display:block;width:100%;max-width:220px;height:auto;margin:0 auto 16px;border:0;border-radius:12px;">`) : ''}
    <div style="font-size:17px;line-height:24px;font-weight:700;color:#0F172A;">${linked(escapeHtml(data.title))}</div>
    ${details}
    <div style="display:inline-block;margin-top:12px;padding:4px 12px;border-radius:999px;background:${tag.background};font-size:12px;font-weight:700;color:${tag.color};">${escapeHtml(tag.text)}</div>
  </td></tr>
</table>`,
        paragraph(escapeHtml(next)),
        button(action, page),
        secondaryButton('Notification settings', SETTINGS_PATH),
        paragraph(escapeHtml(THANKS)),
      ].join('\n'),
    }),
    text: [
      hello,
      '',
      news,
      '',
      `Product: ${data.title}`,
      ...textDetails,
      '',
      next,
      '',
      ...textLink(action, page),
      ...textLink('Notification settings', SETTINGS_PATH),
      THANKS,
      '',
      ...textFooter(),
    ].join('\n'),
  };
};

export const priceDropEmail = (data: PriceDropEmailData) => {
  const { previousPrice, currentPrice, discountPercentage, savedIn, title } = data;
  const saved = money(Math.round((previousPrice - currentPrice) * 100) / 100);
  return savedProductEmail({
    data,
    subject: `Price Drop Alert! Your ${savedIn === 'cart' ? 'Cart' : 'Wishlist'} Product Is Now Cheaper`,
    preheader: `${title} is now ${money(currentPrice)}, down from ${money(previousPrice)}.`,
    title: 'A product you saved is cheaper',
    news: 'Good news! A product you saved has become cheaper.',
    tag: { text: `You save ${saved} (${discountPercentage}%)`, background: '#DCFCE7', color: '#166534' },
    details: `<div style="margin-top:10px;font-size:22px;line-height:28px;font-weight:700;color:#0F172A;">${money(currentPrice)} <span style="font-size:15px;font-weight:400;color:#64748B;text-decoration:line-through;">${money(previousPrice)}</span></div>`,
    textDetails: [`Previous price: ${money(previousPrice)}`, `New price: ${money(currentPrice)}`, `You save: ${saved} (${discountPercentage}%)`],
    next: 'You can now purchase this product at a lower price. Prices can change again at any time.',
    action: 'Shop Now',
  });
};

export const savedLowStockEmail = (data: SavedLowStockEmailData) => {
  const left = `${data.stock} ${data.stock === 1 ? 'unit' : 'units'}`;
  return savedProductEmail({
    data,
    subject: 'Hurry! Your Saved Product Is Almost Sold Out',
    preheader: `Only ${left} of ${data.title} left.`,
    title: 'Almost sold out',
    news: 'The product you saved is running low on stock.',
    tag: { text: `Only ${data.stock} left`, background: '#FEF3C7', color: '#92400E' },
    details: `<div style="margin-top:8px;font-size:14px;color:#1F2937;">Remaining stock: <strong>${left}</strong></div>`,
    textDetails: [`Remaining stock: ${left}`],
    next: 'Complete your purchase before the product becomes unavailable.',
    action: 'View Product',
  });
};
