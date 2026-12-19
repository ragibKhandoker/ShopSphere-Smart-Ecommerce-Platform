import { BRAND, button, escapeHtml, firstName, heading, layout, paragraph, siteUrl, textFooter, textLink } from './layout.ts';

// "Good news, it's back" (services/stockNotifications.ts, docs/STOCK_NOTIFICATIONS.md).

export interface BackInStockEmailData {
  /** '' for a guest. */
  name: string;
  productId: string;
  title: string;
  image: string;
  /** For the delivery hook (services/emailHooks.ts): which subscription, and which of its emails. */
  subscription: string;
  round: number;
}

/** Email apps need a full address. Photos on our own server are served under the site's /api. */
export const photoUrl = (image: string) => (/^https?:\/\//.test(image) ? image : image.startsWith('/') && siteUrl() ? siteUrl() + image : '');

export const backInStockEmail = ({ name, productId, title, image }: BackInStockEmailData) => {
  const page = `/product/${productId}`;
  const hello = name ? `Hello ${firstName(name)},` : 'Hello,';
  const news = 'Great news! The product you were waiting for is now available.';
  const next = 'This product is currently back in stock. You can now visit our store and place your order.';
  const thanks = `Thank you for shopping with ${BRAND}!`;
  const photo = photoUrl(image);
  const link = siteUrl() ? escapeHtml(siteUrl() + page) : '';
  const linked = (html: string) => (link ? `<a href="${link}" style="color:#0F172A;text-decoration:none;">${html}</a>` : html);

  return {
    subject: 'Good News! Your Product Is Back in Stock',
    html: layout({
      preheader: `${title} is available again.`,
      hasCode: false,
      reason: `you asked ${BRAND} to tell you when this product is back in stock. We send it once`,
      body: [
        heading('Your product is back in stock'),
        paragraph(escapeHtml(hello)),
        paragraph(news),
        `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 22px;border:1px solid #E5E7EB;border-radius:14px;">
  <tr><td align="center" style="padding:22px 20px;">
    ${photo ? linked(`<img src="${escapeHtml(photo)}" alt="${escapeHtml(title)}" width="220" style="display:block;width:100%;max-width:220px;height:auto;margin:0 auto 16px;border:0;border-radius:12px;">`) : ''}
    <div style="font-size:17px;line-height:24px;font-weight:700;color:#0F172A;">${linked(escapeHtml(title))}</div>
    <div style="display:inline-block;margin-top:10px;padding:4px 12px;border-radius:999px;background:#DCFCE7;font-size:12px;font-weight:700;color:#166534;">Back in stock</div>
  </td></tr>
</table>`,
        paragraph(next),
        button('Shop Now', page),
        paragraph(escapeHtml(thanks)),
      ].join('\n'),
    }),
    text: [hello, '', news, '', `Product: ${title}`, '', next, '', ...textLink('Shop Now', page), thanks, '', ...textFooter()].join('\n'),
  };
};
