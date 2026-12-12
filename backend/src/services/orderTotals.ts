import { FREE_SHIPPING_MIN, SHIPPING_FEE } from '../models/Order.ts';

/** What an order costs. Free delivery goes by the price of the products, before any discount. */
export const orderTotals = (itemsTotal: number, discount = 0) => {
  const shippingFee = itemsTotal >= FREE_SHIPPING_MIN ? 0 : SHIPPING_FEE;
  return { itemsTotal, discount, shippingFee, total: itemsTotal - discount + shippingFee };
};
