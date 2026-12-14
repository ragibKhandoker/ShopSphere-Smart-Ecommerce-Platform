import type { CurrentPrice } from '@shopsphere/shared';
import { FREE_SHIPPING_MIN, SHIPPING_FEE } from '../models/Order.ts';

const round2 = (n: number) => Math.round(n * 100) / 100;

export const sumOf = (lines: { amount: number }[]) => round2(lines.reduce((sum, l) => sum + l.amount, 0));

/** Free delivery goes by the price of the products, before any discount. */
export const shippingFeeFor = (itemsTotal: number) => (itemsTotal >= FREE_SHIPPING_MIN ? 0 : SHIPPING_FEE);

/** What an order costs. The one place where that is worked out: for the checkout page and for the order itself. */
export const orderTotals = (itemsTotal: number, { discount = 0, shippingDiscount = 0 } = {}) => {
  const shippingFee = shippingFeeFor(itemsTotal) - shippingDiscount;
  return { itemsTotal, discount, shippingFee, shippingDiscount, total: round2(itemsTotal - discount + shippingFee) };
};

export interface PricedLine extends CurrentPrice {
  categoryId: string | null;
  /** null: ShopSphere's own. */
  sellerId: string | null;
  quantity: number;
}

/** The lines as the coupon rules need them. */
export const valuesOf = (lines: PricedLine[]) =>
  lines.map(({ productId, categoryId, sellerId, price, quantity }) => ({ productId, categoryId, sellerId, amount: round2(price * quantity) }));
