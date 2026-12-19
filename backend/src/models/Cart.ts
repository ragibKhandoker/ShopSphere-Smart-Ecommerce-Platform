import mongoose from 'mongoose';

/** Most different products kept. An order takes fewer (MAX_ORDER_ITEMS); the customer sorts that out at checkout. */
export const MAX_CART_LINES = 100;

// The cart of a signed-in account (services/cart.ts). Only which products and how many: names, prices and stock
// are always read from the product. The browser keeps its own copy, so guests have a cart as well.
const cartSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    items: {
      type: [
        {
          _id: false,
          productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
          quantity: { type: Number, required: true, min: 1 },
          addedAt: { type: Date, default: Date.now, required: true },
        },
      ],
      default: [],
    },
  },
  { timestamps: true },
);

// Who has a product in the cart: for alerts (services/customerAlerts.ts), and when it is deleted.
cartSchema.index({ 'items.productId': 1 });

export default mongoose.model('Cart', cartSchema);
