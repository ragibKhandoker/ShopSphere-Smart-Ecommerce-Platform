import type { InventoryTransactionType } from '@shopsphere/shared';
import mongoose from 'mongoose';

export const INVENTORY_TRANSACTION_TYPES = ['STOCK_DEDUCTED', 'STOCK_RESTORED'] as const satisfies readonly InventoryTransactionType[];

// Every time an order took a product out of stock, or a cancellation or a return put it back. Only ever added to
// (services/inventory.ts). Products have no variants, so the product itself is what is counted.
const inventoryTransactionSchema = new mongoose.Schema(
  {
    type: { type: String, enum: INVENTORY_TRANSACTION_TYPES, required: true },
    reason: { type: String, enum: ['ORDER_PLACED', 'ORDER_CANCELLED', 'ORDER_RETURNED'], required: true },
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    // As it was called then: the product may be renamed or deleted.
    title: { type: String, default: '' },
    // Empty for ShopSphere's own products.
    seller: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true },
    orderNumber: { type: String, required: true },
    // Which cancellation of the order.
    cancellation: { type: mongoose.Schema.Types.ObjectId },
    // Or which return.
    return: { type: mongoose.Schema.Types.ObjectId },
    quantity: { type: Number, required: true, min: 1 },
    previousStock: { type: Number, default: null },
    newStock: { type: Number, default: null },
    // What happened, in one name: the same movement can't be written down twice.
    referenceId: { type: String, required: true, unique: true },
    at: { type: Date, required: true },
  },
  { versionKey: false },
);

inventoryTransactionSchema.index({ at: -1 });
inventoryTransactionSchema.index({ seller: 1, at: -1 });
inventoryTransactionSchema.index({ order: 1 });

export default mongoose.model('InventoryTransaction', inventoryTransactionSchema);
