import { BRAND, button, escapeHtml, firstName, heading, layout, paragraph, secondaryButton, textFooter, textLink } from './layout.ts';
import { photoUrl } from './stockEmails.ts';

// To a seller: a product runs low, or is sold out (services/stockAlerts.ts, docs/INVENTORY_ALERTS.md).

export interface StockAlertEmailData {
  name: string;
  productId: string;
  title: string;
  image: string;
  sku: string;
  /** What is left. 0: sold out. */
  stock: number;
  /** The product's low stock limit. */
  threshold: number;
  /** Which of the product's alerts (services/emailHooks.ts). */
  round: number;
}

const ALERTS_PAGE = '/seller/inventory-alerts';

export const stockAlertEmail = ({ name, productId, title, image, sku, stock, threshold }: StockAlertEmailData) => {
  const soldOut = stock <= 0;
  const left = `${stock} ${stock === 1 ? 'unit' : 'units'}`;
  const hello = `Hello ${firstName(name)},`;
  const news = soldOut
    ? 'This product is now completely out of stock, so customers can’t order it any more.'
    : `This product is running low: only ${left} left. Consider restocking soon, so you don’t miss any orders.`;
  const next = soldOut
    ? 'Update your inventory to make it available again. Customers who asked to be told get an email as soon as it’s back.'
    : `You get this alert when ${threshold} or fewer are left. You can change that number for each product.`;
  const tag = soldOut ? { text: 'Sold out', background: '#FEE2E2', color: '#991B1B' } : { text: 'Low stock', background: '#FEF3C7', color: '#92400E' };
  const photo = photoUrl(image);
  const productPage = `/seller/products/${productId}/edit`;

  return {
    subject: soldOut ? 'Sold Out Alert: Your Product Is Now Out of Stock' : 'Low Stock Alert: Your Product Needs Restocking',
    html: layout({
      preheader: soldOut ? `${title} is sold out.` : `Only ${left} of ${title} left.`,
      hasCode: false,
      reason: `you sell this product on ${BRAND}. We send it once each time its stock runs low or out`,
      body: [
        heading(soldOut ? 'Your product is sold out' : 'Your product needs restocking'),
        paragraph(escapeHtml(hello)),
        paragraph(escapeHtml(news)),
        `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 22px;border:1px solid #E5E7EB;border-radius:14px;">
  <tr>
    ${photo ? `<td width="88" valign="top" style="padding:16px 0 16px 16px;"><img src="${escapeHtml(photo)}" alt="" width="72" height="72" style="display:block;width:72px;height:72px;border:0;border-radius:10px;object-fit:cover;"></td>` : ''}
    <td valign="top" style="padding:16px;">
      <div style="font-size:16px;line-height:22px;font-weight:700;color:#0F172A;">${escapeHtml(title)}</div>
      ${sku ? `<div style="margin-top:2px;font-size:13px;color:#64748B;">SKU ${escapeHtml(sku)}</div>` : ''}
      <div style="display:inline-block;margin-top:10px;padding:4px 12px;border-radius:999px;background:${tag.background};font-size:12px;font-weight:700;color:${tag.color};">${tag.text}</div>
      <div style="margin-top:10px;font-size:14px;color:#1F2937;">Current stock: <strong>${left}</strong></div>
    </td>
  </tr>
</table>`,
        button('Update Stock', productPage),
        secondaryButton('Open Inventory Alerts', ALERTS_PAGE),
        paragraph(escapeHtml(next)),
      ].join('\n'),
    }),
    text: [
      hello,
      '',
      news,
      '',
      `Product: ${title}`,
      ...(sku ? [`SKU: ${sku}`] : []),
      `Current stock: ${left}`,
      '',
      ...textLink('Update stock', productPage),
      ...textLink('Inventory Alerts', ALERTS_PAGE),
      next,
      '',
      ...textFooter(),
    ].join('\n'),
  };
};
