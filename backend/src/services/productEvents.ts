import type mongoose from 'mongoose';
import { checkCustomerAlerts } from './customerAlerts.ts';
import { checkStockAlerts } from './stockAlerts.ts';

/**
 * The one place to report that the price, the stock or the low-stock limit of products may have changed: an order,
 * a cancellation, an edit by a seller or an admin. Looks whether the seller (docs/INVENTORY_ALERTS.md) or the
 * customers who saved it (docs/CUSTOMER_ALERTS.md) have to be told.
 *
 * Never throws. Call it without `await`, once the change is saved: nobody waits for an alert.
 */
export const productsChanged = async (productIds: readonly (mongoose.Types.ObjectId | string)[]) => {
  await Promise.all([checkStockAlerts(productIds), checkCustomerAlerts(productIds)]);
};
