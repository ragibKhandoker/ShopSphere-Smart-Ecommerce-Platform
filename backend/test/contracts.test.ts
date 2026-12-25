// The API contract (shared/src): does the running API really answer with what the types promise?
//
//   npm test
//
// TypeScript only checks our code; what a model's toJSON leaves in or out it can't see. So each
// main type has a shape here, and real replies are compared with it. The shapes are tied to the
// types: a field added to the contract and not here fails `npm run typecheck`.

import type {
  ModerationRequirements,
  SellerModerationReason,
  SellerModerationSummary,
  Address,
  AdminUser,
  AdminUserDetail,
  AdminUserStats,
  ChatCustomerInfo,
  ChatMessage,
  ChatPerson,
  ChatProduct,
  ChatUnreadCount,
  Conversation,
  ConversationDetail,
  AdminCategory,
  AdminCoupon,
  AdminProduct,
  ApiError,
  ApiErrorCode,
  Banner,
  Cancellation,
  CancellationRecord,
  CancelledItem,
  CancelReason,
  CancelRequest,
  CancelRequestRecord,
  OrderCancellation,
  CustomerCancelReason,
  InventoryAlert,
  InventoryAlertProduct,
  InventoryAlertSummary,
  InventoryTransaction,
  Refund,
  SellerCancellation,
  Category,
  Coupon,
  CouponQuote,
  PromoCode,
  PromoCodeOverview,
  PromoCodeUsage,
  SavePromoCodeRequest,
  Order,
  OrderCoupon,
  OrderItem,
  PaginationMeta,
  Product,
  ProductFacets,
  ProductImage,
  ProfileCompletion,
  SellerApplication,
  SellerInfo,
  SellerOrder,
  SellerOrderDetails,
  SellerOrderEvent,
  SellerOrderNote,
  SellerOrderStats,
  Shipment,
  SearchSuggestion,
  SellerProduct,
  ShippingAddress,
  DeviceDetails,
  DeviceInfo,
  RecognizedDevice,
  SignInSession,
  Testimonial,
  TopPromoCode,
  User,
  VerificationInfo,
  WishlistItem,
  Notification,
  NotificationStats,
  AdminMessage,
  AdminMessageSummary,
  MessageDeliveryRow,
  MessageOverview,
  ReceivedMessage,
  RecipientPreview,
  EmailLog,
  EmailLogDetail,
  EmailLogStats,
  Fulfillment,
  OrderItemCampaign,
  ProductCampaign,
  OrderReturn,
  ReturnEvent,
  ReturnReason,
  ReturnStatus,
  ReturnedItem,
  SellerReturn,
} from '@shopsphere/shared';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, describe, it, mock } from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = crypto.randomBytes(48).toString('hex');
for (const name of ['LOGIN_RATE_LIMIT', 'REGISTER_RATE_LIMIT', 'COUPON_CHECK_RATE_LIMIT']) process.env[name] = '100000';
for (const name of ['CLIENT_URL', 'JWT_SECRET']) delete process.env[name];

mock.module(new URL('../src/config/mailer.ts', import.meta.url).href, {
  namedExports: { sendMail: async () => {}, isMailConfigured: () => true, verifyMailer: async () => true },
});

const { default: app } = await import('../src/app.js');
const { default: User_ } = await import('../src/models/User.js');
const { default: Product_ } = await import('../src/models/Product.js');
const { default: Banner_ } = await import('../src/models/Banner.js');
const { default: Testimonial_ } = await import('../src/models/Testimonial.js');
const { issueWelcomeCoupon } = await import('../src/services/coupons.ts');

// ---------- Shapes ----------

/** Fails with the path of the value when it isn't a T. */
type Check<T> = { (value: unknown, path: string): void; readonly type?: T };
type Shape<T> = { [K in keyof T]-?: Check<T[K]> };

const typeOf =
  <T>(name: 'string' | 'number' | 'boolean'): Check<T> =>
  (value, path) =>
    assert.equal(typeof value, name, `${path} should be a ${name}, got ${JSON.stringify(value)}`);
const str = typeOf<string>('string');
const num = typeOf<number>('number');
const bool = typeOf<boolean>('boolean');
const iso: Check<string> = (value, path) =>
  assert.match(String(value), /^\d{4}-\d\d-\d\dT[\d:.]+Z$/, `${path} should be an ISO date, got ${JSON.stringify(value)}`);
const oneOf =
  <const T extends string>(...values: T[]): Check<T> =>
  (value, path) =>
    assert.ok((values as unknown[]).includes(value), `${path}: unexpected ${JSON.stringify(value)}`);
const orNull =
  <T>(check: Check<T>): Check<T | null> =>
  (value, path) => {
    if (value !== null) check(value, path);
  };
/** For fields the contract marks with `?`. */
const opt =
  <T>(check: Check<T>): Check<T | undefined> =>
  (value, path) => {
    if (value !== undefined) check(value, path);
  };
const list =
  <T>(check: Check<T>): Check<T[]> =>
  (value, path) => {
    assert.ok(Array.isArray(value), `${path} should be a list`);
    value.forEach((item, i) => check(item, `${path}[${i}]`));
  };
const obj =
  <T extends object>(shape: Shape<T>): Check<T> =>
  (value, path) => {
    assert.ok(value && typeof value === 'object', `${path} should be an object, got ${JSON.stringify(value)}`);
    for (const key of Object.keys(shape) as (keyof T & string)[]) {
      (shape[key] as Check<unknown>)((value as Record<string, unknown>)[key], `${path}.${key}`);
    }
  };

const sellerInfo = obj<SellerInfo>({
  shopName: str,
  slug: str,
  businessType: oneOf('individual', 'company'),
  description: str,
  logo: str,
  banner: str,
  category: str,
  location: str,
  contactEmail: str,
  contactPhone: str,
  status: oneOf('pending', 'approved', 'rejected'),
  statusReason: str,
  appliedAt: iso,
  reviewedAt: orNull(iso),
});
const user = obj<User>({
  id: str,
  name: str,
  email: str,
  phone: str,
  avatar: str,
  dateOfBirth: str,
  role: oneOf('customer', 'seller', 'admin'),
  emailVerified: bool,
  twoFactorEnabled: bool,
  seller: orNull(sellerInfo),
  createdAt: iso,
});
const shippingAddress: Shape<ShippingAddress> = { fullName: str, phone: str, street: str, city: str, state: str, postalCode: str, country: str };
const address = obj<Address>({ ...shippingAddress, id: str, type: oneOf('home', 'office', 'other'), isDefault: bool, createdAt: iso, updatedAt: iso });
const session = obj<SignInSession>({
  id: str,
  device: obj({ browser: str, os: str, type: oneOf('desktop', 'mobile', 'tablet') }),
  browserVersion: str,
  ip: str,
  location: str,
  signedInAt: iso,
  lastActiveAt: iso,
  expiresAt: iso,
  current: bool,
});
const recognizedDevice = {
  id: str,
  device: obj<DeviceInfo>({ browser: str, os: str, type: oneOf('desktop', 'mobile', 'tablet') }),
  browserVersion: str,
  ip: str,
  location: str,
  firstSeenAt: iso,
  lastSeenAt: iso,
  status: oneOf('trusted', 'revoked'),
  signedIn: bool,
  current: bool,
};
const verification = obj<VerificationInfo>({ email: str, ticket: str, codeLength: num, expiresIn: num, resendIn: num, maxAttempts: num });
const fieldKey = oneOf('fullName', 'email', 'profilePicture', 'phoneNumber', 'shippingAddress', 'notificationPreferences');
const completion = obj<ProfileCompletion>({
  completionPercentage: num,
  completedFields: list(fieldKey),
  incompleteFields: list(fieldKey),
  isComplete: bool,
  fields: list(obj({ key: fieldKey, weight: num, required: bool, complete: bool, gain: num })),
});

const image = obj<ProductImage>({
  id: str,
  public_id: str,
  secure_url: str,
  provider: oneOf('cloudinary', 'local', 'external'),
  width: opt(num),
  height: opt(num),
  format: opt(str),
  bytes: opt(num),
  isPrimary: bool,
  order: num,
});
const breadcrumb = { id: str, name: str, slug: str, path: str };
const availability = oneOf('available', 'coming_soon', 'discontinued');
const sellerOfProduct: Check<Product['seller']> = (value, path) => {
  if (value && typeof value === 'object') obj({ shopName: str, slug: str })(value, path);
  else if (value !== null && value !== undefined) str(value, path);
};
const productCampaign = obj<ProductCampaign>({
  id: str,
  slug: str,
  name: str,
  type: oneOf('flash_sale', 'seasonal', 'festival', 'special', 'clearance', 'custom'),
  price: num,
  regularPrice: num,
  discount: num,
  endsAt: iso,
  allocated: orNull(num),
  remaining: orNull(num),
  soldOut: bool,
  maxPerCustomer: orNull(num),
});
const productSeo = { seoTitle: opt(str), seoDescription: opt(str), seoImage: opt(str), canonicalPath: opt(str) };
const product = obj<Product>({
  id: str,
  title: str,
  slug: opt(str),
  brand: str,
  brandId: opt(orNull(str)),
  brandPage: opt(orNull(obj({ name: str, slug: str, logo: str }))),
  category: str,
  categoryPath: opt(list(obj(breadcrumb))),
  shortDescription: opt(str),
  description: opt(str),
  highlights: opt(list(str)),
  tags: opt(list(str)),
  sku: opt(str),
  ...productSeo,
  price: num,
  oldPrice: opt(num),
  discount: num,
  rating: num,
  reviews: num,
  reviewSummary: opt(orNull(obj({ rating: num, count: num }))),
  stock: num,
  availability: opt(availability),
  sold: num,
  image: str,
  images: opt(list(image)),
  isFlashSale: opt(bool),
  flashSaleEndsAt: opt(orNull(iso)),
  isBestSeller: opt(bool),
  isNewArrival: opt(bool),
  isFeatured: opt(bool),
  visibility: opt(oneOf('public', 'unlisted')),
  createdAt: opt(iso),
  seller: sellerOfProduct,
  campaign: opt(orNull(productCampaign)),
});
const adminProductFields: Shape<Omit<AdminProduct, 'seller'>> = {
  id: str,
  title: str,
  slug: opt(str),
  brand: str,
  brandId: opt(orNull(str)),
  category: str,
  subcategory: opt(str),
  sku: opt(str),
  shortDescription: opt(str),
  description: opt(str),
  highlights: opt(list(str)),
  tags: list(str),
  ...productSeo,
  seoKeywords: opt(list(str)),
  price: num,
  oldPrice: opt(num),
  regularPrice: num,
  discountPrice: orNull(num),
  discount: num,
  costPrice: opt(num),
  stock: num,
  lowStockThreshold: num,
  stockStatus: oneOf('in_stock', 'low_stock', 'out_of_stock'),
  sold: num,
  rating: num,
  image: opt(str),
  images: list(image),
  isFeatured: bool,
  isFlashSale: bool,
  flashSaleEndsAt: opt(orNull(iso)),
  isBestSeller: bool,
  isNewArrival: bool,
  status: oneOf('active', 'draft', 'archived'),
  visibility: oneOf('public', 'unlisted'),
  availability,
  isActive: bool,
  createdAt: iso,
  updatedAt: iso,
};
const facets = obj<ProductFacets>({
  brands: list(obj({ name: str, count: num })),
  categories: list(obj({ slug: str, count: num })),
  price: orNull(obj({ min: num, max: num })),
  ratings: list(obj({ rating: num, count: num })),
  stock: obj({ in_stock: num, low_stock: num, out_of_stock: num }),
  deals: obj({ sale: num, flash: num, featured: num, best: num, new: num }),
});
const suggestion = obj<SearchSuggestion>({
  id: str,
  title: str,
  brand: str,
  categoryName: str,
  price: num,
  oldPrice: opt(num),
  discount: num,
  image: str,
  stock: num,
  availability: opt(availability),
});
const adminProduct = obj<AdminProduct>({ ...adminProductFields, seller: orNull(obj({ shopName: str })) });
const moderationReason = obj<SellerModerationReason>({
  category: oneOf('spam', 'abuse', 'banned', 'restricted', 'misleading', 'fraud', 'duplicate', 'manipulation'),
  message: str,
  policyReference: str,
  requirements: orNull(obj<ModerationRequirements>({ sellerVerification: bool, documentation: list(str), adminApproval: bool })),
});
const moderationSummary = obj<SellerModerationSummary>({
  status: oneOf('checking', 'approved', 'flagged', 'pending_review', 'rejected', 'changes_requested', 'suspended'),
  message: str,
  reasons: list(moderationReason),
  feedback: str,
  canResubmit: bool,
  updatedAt: orNull(iso),
});
const sellerProduct = obj<SellerProduct>({
  _id: str,
  id: str,
  status: oneOf('active', 'draft', 'archived'),
  sku: opt(str),
  lowStockThreshold: num,
  title: str,
  brand: str,
  brandId: opt(orNull(str)),
  category: str,
  description: str,
  highlights: list(str),
  price: num,
  oldPrice: opt(num),
  discount: num,
  stock: num,
  sold: num,
  rating: num,
  image: str,
  isActive: bool,
  moderation: opt(moderationSummary),
  createdAt: iso,
  updatedAt: iso,
});

const category = obj<Category>({
  ...breadcrumb,
  description: str,
  image: str,
  parentId: orNull(str),
  level: num,
  displayOrder: num,
  isActive: bool,
  productCount: num,
});
const adminCategory = obj<AdminCategory>({
  ...breadcrumb,
  description: str,
  image: str,
  parentId: orNull(str),
  parentName: orNull(str),
  level: num,
  displayOrder: num,
  isActive: bool,
  visible: bool,
  seoTitle: str,
  seoDescription: str,
  childCount: num,
  productCount: num,
  totalProductCount: num,
  createdAt: opt(iso),
  updatedAt: opt(iso),
});

const orderStatus = oneOf('placed', 'shipped', 'delivered', 'cancelled');
const paymentStatus = oneOf('pending', 'paid', 'failed', 'refunded');
const fulfillmentStatus = oneOf('pending', 'confirmed', 'processing', 'packed', 'shipped', 'out_for_delivery', 'delivery_failed', 'delivered', 'cancelled', 'returned');
const shipment = obj<Shipment>({ courier: opt(str), trackingNumber: opt(str), trackingUrl: opt(str), estimatedDelivery: opt(str) });
const by = oneOf('customer', 'seller', 'admin');
const cancelReason = oneOf<CancelReason>(
  'changed_mind', 'ordered_by_mistake', 'found_better_price', 'delivery_too_slow', 'wrong_product', 'out_of_stock', 'unavailable', 'pricing_error',
  'unable_to_fulfil', 'fraud', 'payment_issue', 'policy_violation', 'customer_request', 'seller_dispute', 'delivery_issue', 'other',
);
const refundStatus = oneOf('pending', 'processing', 'refunded', 'failed');
const cancelRequestFields = {
  status: oneOf('open', 'accepted', 'declined'),
  reason: oneOf<CustomerCancelReason>('changed_mind', 'ordered_by_mistake', 'found_better_price', 'delivery_too_slow', 'wrong_product', 'payment_issue', 'other'),
  description: str,
  at: iso,
  answer: str,
  answeredAt: orNull(iso),
};
const cancelRequest = obj<CancelRequest>(cancelRequestFields);
const sellerCancellationFields = {
  id: str,
  at: iso,
  by,
  reason: cancelReason,
  description: str,
  requested: bool,
  override: bool,
  items: list(obj<CancelledItem>({ product: str, title: str, image: str, price: num, quantity: num, previousStatus: fulfillmentStatus })),
  amount: num,
  stockRestoredAt: orNull(iso),
};
const cancellationFields = {
  ...sellerCancellationFields,
  type: oneOf('order', 'items'),
  orderStatus: orNull(obj({ from: orderStatus, to: orderStatus })),
  refund: orNull(obj<Refund>({ status: refundStatus, amount: num, updatedAt: iso, reference: str })),
};
const cancellation = obj<Cancellation>(cancellationFields);
const returnStatus = oneOf<ReturnStatus>('requested', 'approved', 'rejected', 'completed');
const orderReturnFields = {
  id: str,
  fulfillmentId: str,
  shopName: str,
  at: iso,
  reason: oneOf<ReturnReason>('damaged', 'defective', 'wrong_item', 'not_as_described', 'size_fit', 'changed_mind', 'other'),
  description: str,
  items: list(obj<ReturnedItem>({ product: str, title: str, image: str, price: num, quantity: num })),
  status: returnStatus,
  history: list(obj<ReturnEvent>({ status: returnStatus, at: iso, by, note: str })),
  amount: num,
  refund: orNull(obj<Refund>({ status: refundStatus, amount: num, updatedAt: iso, reference: str })),
  restocked: bool,
};
const orderReturn = obj<OrderReturn>(orderReturnFields);
const { refund: _refund, ...withoutRefund } = orderReturnFields;
const fulfillment = obj<Fulfillment>({
  id: str,
  seller: opt(str),
  shopName: str,
  status: fulfillmentStatus,
  statusHistory: list(obj({ status: fulfillmentStatus, at: iso })),
  subtotal: num,
  shipment: opt(shipment),
  cancelReason: opt(str),
  customerCancel: oneOf('cancel', 'request', 'none'),
  cancelRequest: opt(cancelRequest),
  returnUntil: orNull(iso),
});
const order = (customer: Check<Order['user']>) =>
  obj<Order>({
    id: str,
    orderNumber: str,
    user: customer,
    items: list(obj<OrderItem>({ product: str, title: str, brand: str, image: str, price: num, quantity: num, cancelledQuantity: num, returnedQuantity: num, seller: opt(str), campaign: opt(obj<OrderItemCampaign>({ id: str, name: str, regularPrice: num })) })),
    shippingAddress: obj(shippingAddress),
    paymentMethod: oneOf('cod'),
    paymentStatus,
    paidAt: opt(iso),
    itemsTotal: num,
    shippingFee: num,
    discount: num,
    couponCode: opt(str),
    coupon: opt(obj<OrderCoupon>({ couponId: str, type: oneOf('percentage', 'fixed', 'free_shipping'), value: num, maxDiscount: orNull(num), eligibleSubtotal: num })),
    shippingDiscount: num,
    sellerNote: orNull(str),
    cancelledAmount: num,
    refundAmount: num,
    total: num,
    status: orderStatus,
    statusHistory: list(obj({ status: orderStatus, at: iso })),
    shipment: opt(shipment),
    fulfillments: list(fulfillment),
    partiallyCancelled: bool,
    cancellations: list(cancellation),
    returns: list(orderReturn),
    codVerification: obj({ state: oneOf('none', 'confirmation', 'phone', 'review', 'approved', 'rejected'), onHold: bool }),
    createdAt: iso,
    updatedAt: iso,
  });
const ownOrder = order(str);
const adminOrder = order(orNull(obj<Exclude<Order['user'], string | null>>({ id: str, name: str, email: str })));
const settable = oneOf('confirmed', 'processing', 'packed', 'shipped', 'out_for_delivery', 'delivered', 'delivery_failed');
const sellerOrderItem = { productId: str, title: str, image: str, price: num, quantity: num, cancelledQuantity: num, returnedQuantity: num };
const sellerOrderFields = {
  id: str,
  orderNumber: str,
  createdAt: iso,
  status: fulfillmentStatus,
  statusAt: iso,
  nextStatuses: list(settable),
  canCancel: bool,
  cancelRequested: bool,
  codHold: bool,
  paymentMethod: oneOf('cod'),
  paymentStatus,
  customerName: str,
  customerAvatar: str,
  customerEmail: orNull(str),
  city: str,
  hasNote: bool,
  subtotal: num,
};
const sellerOrder = obj<SellerOrder>({ ...sellerOrderFields, items: list(obj(sellerOrderItem)) });
const updatedByRole = oneOf('customer', 'seller', 'admin');
const sellerOrderEvent = obj<SellerOrderEvent>({ from: orNull(fulfillmentStatus), status: fulfillmentStatus, at: iso, by: updatedByRole, note: str });
const sellerOrderDetails = obj<SellerOrderDetails>({
  ...sellerOrderFields,
  customerNote: orNull(str),
  items: list(obj({ ...sellerOrderItem, sku: str })),
  deliverTo: obj({ fullName: str, city: str, state: str, country: str, street: opt(str), postalCode: opt(str), phone: opt(str) }),
  paidAt: orNull(iso),
  shipment: orNull(shipment),
  cancellation: orNull(obj({ reason: str, by: updatedByRole, at: iso })),
  cancellations: list(obj<SellerCancellation>({ ...sellerCancellationFields, refundStatus: orNull(refundStatus) })),
  returns: list(obj<SellerReturn>({ ...withoutRefund, refundStatus: orNull(refundStatus) })),
  cancelRequest: orNull(cancelRequest),
  history: list(sellerOrderEvent),
});
const sellerOrderStats = obj<SellerOrderStats>({
  totalOrders: num,
  byStatus: obj<SellerOrderStats['byStatus']>({
    pending: opt(num),
    confirmed: opt(num),
    processing: opt(num),
    packed: opt(num),
    shipped: opt(num),
    out_for_delivery: opt(num),
    delivery_failed: opt(num),
    delivered: opt(num),
    cancelled: opt(num),
    returned: opt(num),
  }),
  itemsSold: num,
  orderValue: num,
  averageOrderValue: num,
  paymentsReceived: num,
  paymentsDue: num,
});

const orderSummary = obj<CancellationRecord['order']>({ id: str, orderNumber: str, status: orderStatus, paymentStatus });
const orderCancellation = obj<OrderCancellation>({ ...cancellationFields, order: orderSummary });
const cancellationRecord = obj<CancellationRecord>({ ...cancellationFields, order: orderSummary, customerName: str, byName: str, shops: list(str) });
const cancelRequestRecord = obj<CancelRequestRecord>({
  ...cancelRequestFields,
  order: orderSummary,
  customerName: str,
  fulfillmentId: str,
  shopName: str,
  partStatus: fulfillmentStatus,
  items: list(obj({ title: str, quantity: num })),
});
const inventoryTransaction = obj<InventoryTransaction>({
  id: str,
  type: oneOf('STOCK_DEDUCTED', 'STOCK_RESTORED'),
  reason: oneOf('ORDER_PLACED', 'ORDER_CANCELLED', 'ORDER_RETURNED'),
  product: str,
  title: str,
  order: str,
  orderNumber: str,
  quantity: num,
  previousStock: orNull(num),
  newStock: orNull(num),
  at: iso,
});

const couponTerms = {
  id: str,
  code: str,
  state: oneOf('active', 'used', 'expired', 'disabled'),
  type: oneOf('percentage', 'fixed'),
  value: num,
  maxDiscount: orNull(num),
  minPurchase: num,
  createdAt: iso,
  expiresAt: iso,
  redeemedAt: orNull(iso),
  redeemedDiscount: orNull(num),
};
const coupon = obj<Coupon>({ ...couponTerms, category: oneOf('welcome', 'referral'), referralRole: orNull(oneOf('referrer', 'friend')), description: str, usageLimit: num, usedCount: num, redeemedOrderId: orNull(str) });
const adminCoupon = obj<AdminCoupon>({
  ...couponTerms,
  customer: orNull(obj({ id: str, name: str, email: str })),
  order: orNull(obj({ id: str, orderNumber: str })),
});
const promoType = oneOf('percentage', 'fixed', 'free_shipping');
const quote = obj<CouponQuote>({
  coupon: obj<CouponQuote['coupon']>({ code: str, type: promoType, description: str }),
  prices: list(obj({ productId: str, price: num })),
  itemsTotal: num,
  discount: num,
  shippingFee: num,
  shippingDiscount: num,
  total: num,
});
const promoCode = obj<PromoCode>({
  id: str,
  code: str,
  description: str,
  type: promoType,
  value: num,
  maxDiscount: orNull(num),
  minPurchase: num,
  usageLimit: orNull(num),
  perCustomerLimit: orNull(num),
  newCustomersOnly: bool,
  enabled: bool,
  state: oneOf('active', 'scheduled', 'expired', 'used_up', 'disabled'),
  usedCount: num,
  startsAt: orNull(iso),
  expiresAt: orNull(iso),
  everything: bool,
  categories: list(obj({ id: str, name: str })),
  products: list(obj({ id: str, title: str, image: str })),
  sellers: list(obj({ id: str, shopName: str })),
  createdAt: iso,
  updatedAt: iso,
});
const promoUsage = obj<PromoCodeUsage>({
  id: str,
  usedAt: iso,
  discount: num,
  customer: orNull(obj({ id: str, name: str, email: str })),
  order: orNull(obj({ id: str, orderNumber: str, total: num, status: orderStatus })),
});

const sellerApplication = obj<SellerApplication>({ id: str, name: str, email: str, phone: str, avatar: str, createdAt: iso, products: num, seller: sellerInfo, commissionRate: orNull(num) });
const banner = obj<Banner>({
  _id: str,
  placement: oneOf('hero', 'side', 'promo', 'wide'),
  tag: str,
  title: str,
  subtitle: str,
  cta: str,
  category: str,
  image: str,
  theme: oneOf('light', 'dark'),
  active: bool,
  order: num,
});
const testimonial = obj<Testimonial>({ _id: str, name: str, location: str, rating: num, text: str, product: str, active: bool });
const notification = obj<Notification>({
  id: str,
  type: str as Check<Notification['type']>,
  category: oneOf('orders', 'payments', 'products', 'account', 'marketplace', 'promotions', 'system'),
  title: str,
  message: str,
  isRead: bool,
  readAt: orNull(iso),
  createdAt: iso,
  order: orNull(obj({ id: str, orderNumber: str })),
  productId: orNull(str),
  link: orNull(str),
  gone: bool,
  details: orNull(obj({ status: opt(str), previousStatus: opt(str), courier: opt(str), trackingNumber: opt(str), reason: opt(str) })),
  priceDrop: orNull(obj({ previousPrice: num, currentPrice: num, discountPercentage: num })),
  stockQuantity: orNull(num),
});
const inventoryAlertType = oneOf('low_stock', 'sold_out');
const inventoryAlert = obj<InventoryAlert>({
  id: str,
  type: inventoryAlertType,
  title: str,
  message: str,
  productId: str,
  productName: str,
  image: str,
  stockQuantity: orNull(num),
  isRead: bool,
  readAt: orNull(iso),
  createdAt: iso,
  updatedAt: iso,
  link: orNull(str),
});
const inventoryAlertSummary = obj<InventoryAlertSummary>({ lowStock: num, soldOut: num, needRestocking: num, products: num, unread: num });
const inventoryAlertProduct = obj<InventoryAlertProduct>({
  id: str,
  title: str,
  image: str,
  sku: str,
  stock: num,
  lowStockThreshold: num,
  alertType: inventoryAlertType,
  isActive: bool,
  updatedAt: iso,
});
const notificationStats = obj<NotificationStats>({
  total: num,
  unread: num,
  read: num,
  today: num,
  byCategory: obj({ orders: num, payments: num, products: num, account: num, marketplace: num, promotions: num, system: num }),
});
const MESSAGE_CATEGORIES = ['general', 'promotional', 'discount', 'product_update', 'order_update', 'payment', 'maintenance', 'security', 'important', 'promotions', 'system'] as const;
const messageStats = obj({
  recipients: num,
  inApp: obj({ sent: num, skipped: num, failed: num }),
  email: obj({ queued: num, sent: num, skipped: num, failed: num }),
});
const messageSummaryFields = {
  id: str,
  title: str,
  category: oneOf(...MESSAGE_CATEGORIES),
  status: oneOf('draft', 'scheduled', 'sending', 'sent', 'partially_failed', 'failed', 'cancelled'),
  channels: obj({ inApp: bool, email: bool }),
  audienceLabel: str,
  createdBy: str,
  createdAt: iso,
  scheduledAt: orNull(iso),
  sentAt: orNull(iso),
  stats: messageStats,
  legacy: bool,
};
const messageSummary = obj<AdminMessageSummary>(messageSummaryFields);
const messageCta = orNull(obj({ label: str, link: str }));
const adminMessage = obj<AdminMessage>({
  ...messageSummaryFields,
  subject: str,
  content: str,
  audience: obj({
    type: oneOf('all', 'roles', 'segment', 'users'),
    roles: opt(list(oneOf('customer', 'seller', 'admin'))),
    segment: opt(oneOf('customers_active', 'customers_inactive', 'customers_with_orders', 'customers_without_orders', 'customers_recent_buyers', 'sellers_approved')),
    userIds: opt(list(str)),
  }),
  selectedUsers: list(obj({ id: str, name: str, email: str, role: oneOf('customer', 'seller', 'admin') })),
  cta: messageCta,
  updatedAt: orNull(iso),
  startedAt: orNull(iso),
});
const messageOverview = obj<MessageOverview>({ messagesSent: num, inAppSent: num, emailsSent: num, delivered: num, failed: num, scheduled: num, emailsQueued: num });
const recipientPreview = obj<RecipientPreview>({
  eligible: num,
  inApp: obj({ reach: num, optedOut: num }),
  email: obj({ reach: num, optedOut: num, noVerifiedEmail: num }),
  excluded: num,
  preference: str,
});
const messageDelivery = obj<MessageDeliveryRow>({
  id: str,
  recipient: str,
  email: str,
  channel: oneOf('inApp', 'email'),
  status: oneOf('pending', 'queued', 'sent', 'skipped', 'failed'),
  reason: orNull(str),
  attempts: num,
  lastAttemptAt: orNull(iso),
  sentAt: orNull(iso),
});
const receivedMessage = obj<ReceivedMessage>({
  id: str,
  title: str,
  content: str,
  category: oneOf(...MESSAGE_CATEGORIES),
  cta: messageCta,
  receivedAt: iso,
  notificationId: orNull(str),
  isRead: bool,
});
const EMAIL_TYPES = ['order_received', 'order_confirmed', 'order_shipped', 'order_delivered', 'order_cancelled', 'order_update', 'payment_received', 'refund', 'cancellation_request', 'seller_new_order', 'welcome', 'security', 'account_data', 'account_closure'] as const;
const emailLogFields = {
  id: str,
  type: oneOf(...EMAIL_TYPES),
  status: oneOf('pending', 'sending', 'sent', 'failed'),
  recipient: str,
  subject: orNull(str),
  orderId: orNull(str),
  orderNumber: orNull(str),
  attempts: num,
  maxAttempts: num,
  lastAttemptAt: orNull(iso),
  nextAttemptAt: orNull(iso),
  sentAt: orNull(iso),
  lastError: orNull(str),
  retries: num,
  canRetry: bool,
  createdAt: iso,
  updatedAt: iso,
};
const emailLog = obj<EmailLog>(emailLogFields);
const emailLogDetail = obj<EmailLogDetail>({ ...emailLogFields, event: str, retriedAt: orNull(iso) });
const emailLogStats = obj<EmailLogStats>({
  total: num,
  sent: num,
  pending: num,
  sending: num,
  failed: num,
  today: obj({ sent: num, failed: num }),
  byType: list(obj({ type: oneOf(...EMAIL_TYPES), total: num, sent: num, failed: num })),
});
const chatProduct = obj<ChatProduct>({ id: str, title: str, image: str, price: num, available: bool });
const chatPerson = obj<ChatPerson>({
  id: str,
  name: str,
  avatar: str,
  role: oneOf('customer', 'seller'),
  storeSlug: orNull(str),
  online: bool,
  lastSeenAt: orNull(iso),
});
const conversationFields = {
  id: str,
  status: oneOf('active', 'closed'),
  role: oneOf('customer', 'seller'),
  with: chatPerson,
  product: orNull(chatProduct),
  lastMessage: orNull(
    obj({ preview: str, at: iso, mine: bool, status: oneOf('sent', 'delivered', 'read'), type: oneOf('text', 'image', 'system') }),
  ),
  unread: num,
  closedAt: orNull(iso),
  createdAt: iso,
};
const conversation = obj<Conversation>(conversationFields);
const conversationDetail = obj<ConversationDetail>({
  ...conversationFields,
  customer: orNull(obj<ChatCustomerInfo>({ memberSince: iso, ordersWithShop: num })),
});
const chatMessage = obj<ChatMessage>({
  id: str,
  conversationId: str,
  senderId: str,
  receiverId: str,
  content: str,
  type: oneOf('text', 'image', 'system'),
  attachments: list(obj({ url: str, name: str, type: str })),
  product: orNull(chatProduct),
  status: oneOf('sent', 'delivered', 'read'),
  deliveredAt: orNull(iso),
  readAt: orNull(iso),
  clientId: orNull(str),
  createdAt: iso,
});
const chatUnread = obj<ChatUnreadCount>({ messages: num, conversations: num });
const adminUserFields = {
  id: str,
  name: str,
  email: str,
  phone: str,
  avatar: str,
  role: oneOf('customer', 'seller', 'admin'),
  status: oneOf('active', 'blocked'),
  isEmailVerified: bool,
  createdAt: iso,
  lastLoginAt: orNull(iso),
  shopName: orNull(str),
};
const adminUser = obj<AdminUser>(adminUserFields);
const adminUserStats = obj<AdminUserStats>({
  total: num,
  active: num,
  blocked: num,
  newLast30Days: num,
  byRole: obj({ customer: num, seller: num, admin: num }),
});
const adminUserDetail = obj<AdminUserDetail>({
  ...adminUserFields,
  block: orNull(obj({ at: orNull(iso), reason: str, by: orNull(obj({ id: str, name: str })) })),
  seller: orNull(obj({ shopName: str, slug: str, status: oneOf('pending', 'approved', 'rejected') })),
  activity: obj({
    orders: num,
    spent: num,
    reviews: num,
    activeSessions: num,
    recentOrders: list(obj({ id: str, orderNumber: str, status: str, total: num, createdAt: iso })),
  }),
  history: list(obj({ id: str, action: oneOf('block', 'unblock'), reason: str, admin: orNull(obj({ id: str, name: str, email: str })), createdAt: iso })),
  canChangeStatus: bool,
});
const paging = obj<PaginationMeta>({ total: num, page: num, pages: num });

/** Never in any reply, at any depth. */
const SECRET = /^(password|passwordHash|passwordChangedAt|googleId|otpHash|tokenHash|refreshToken|requestId|pendingEmails|stack)$/;
const noSecrets = (value: unknown, path = 'body'): void => {
  if (!value || typeof value !== 'object') return;
  for (const [key, inner] of Object.entries(value)) {
    if (key === 'errors') continue; // field names with messages, e.g. errors.password
    assert.doesNotMatch(key, SECRET, `${path}.${key} must not be sent`);
    noSecrets(inner, `${path}.${key}`);
  }
};

// ---------- Helpers ----------

const PASSWORD = 'Secret123';
const ADDRESS = { fullName: 'Rahim Ahmed', phone: '+8801712345678', street: 'House 12, Road 5', city: 'Dhaka', state: 'Dhaka', postalCode: '1212', country: 'Bangladesh', type: 'home', isDefault: true };

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
const tokens = { customer: '', seller: '', admin: '' };
type Who = keyof typeof tokens;

const send = (method: Method, path: string, who?: Who, body?: object) => {
  const r = request(app)[method](`/api/v1${path}`);
  if (who) r.set('Authorization', `Bearer ${tokens[who]}`);
  return body ? r.send(body) : r;
};
/** A call that must work. Returns the body. */
const ok = async (method: Method, path: string, who?: Who, body?: object) => {
  const res = await send(method, path, who, body);
  assert.ok(res.status < 300, `${method} ${path}: ${res.status} ${JSON.stringify(res.body)}`);
  noSecrets(res.body);
  return res.body;
};
/** A call that must be refused, in the one format every error has. */
const refused = async (status: number, code: ApiErrorCode, method: Method, path: string, who?: Who, body?: object): Promise<ApiError> => {
  const res = await send(method, path, who, body);
  assert.equal(res.status, status, JSON.stringify(res.body));
  assert.equal(res.body.success, false);
  assert.equal(res.body.code, code);
  str(res.body.message, 'message');
  noSecrets(res.body);
  return res.body;
};

const adminPayload = {
  title: 'Desk Lamp',
  shortDescription: 'A lamp',
  description: 'A warm desk lamp.',
  sku: 'LAMP-1',
  brand: 'Acme',
  category: 'home',
  regularPrice: 900,
  discountPrice: 700,
  costPrice: 400,
  stock: 20,
  lowStockThreshold: 5,
  availability: 'available',
  tags: ['lamp'],
  highlights: ['Warm light'],
  status: 'draft',
  visibility: 'public',
  imageLayout: [],
};

let mongod: MongoMemoryServer;
let customerId = '';
let sellerId = '';
let addressId = '';
let productId = '';
let sellerProductId = '';
let orderId = '';

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  const base = { name: 'Rahim Ahmed', password: PASSWORD, phone: '+8801712345678', isEmailVerified: true };
  const shop = { shopName: 'Gadget House', slug: 'gadget-house', businessType: 'individual', status: 'approved' };
  const [customer, seller] = await Promise.all([
    User_.create({ ...base, email: 'customer@example.com', role: 'customer' }),
    User_.create({ ...base, email: 'seller@example.com', role: 'seller', seller: shop }),
    User_.create({ ...base, email: 'admin@example.com', role: 'admin' }),
  ]);
  customerId = customer.id;
  sellerId = seller.id;
  for (const who of Object.keys(tokens) as Who[]) {
    tokens[who] = (await ok('post', '/auth/login', undefined, { email: `${who}@example.com`, password: PASSWORD })).data.accessToken;
  }
  await ok('post', '/categories', 'admin', { name: 'Home' });
  const photo = 'https://example.com/p.jpg';
  const own = await Product_.create({ title: 'Phone', brand: 'Acme', category: 'home', image: photo, price: 600, oldPrice: 800, stock: 50 });
  const theirs = await Product_.create({ title: 'Cable', brand: 'Acme', category: 'home', image: photo, price: 200, stock: 3, seller: seller._id });
  productId = own.id;
  sellerProductId = theirs.id;
});
after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

// ---------- Replies ----------

describe('replies match the contract', () => {
  it('sign-up, sign-in and sessions', async () => {
    const signUp = { accountType: 'buyer', name: 'Karim Uddin', email: 'new@example.com', password: PASSWORD, confirmPassword: PASSWORD, phone: '01712345678' };
    verification((await ok('post', '/auth/register', undefined, signUp)).verification, 'verification');
    const signedIn = await ok('post', '/auth/login', undefined, { email: 'seller@example.com', password: PASSWORD });
    str(signedIn.data.accessToken, 'accessToken');
    user(signedIn.data.user, 'user');
    sellerInfo(signedIn.data.user.seller, 'user.seller');
    user((await ok('get', '/auth/me', 'customer')).user, 'me');
    list(session)((await ok('get', '/auth/sessions', 'customer')).data.sessions, 'sessions');
    const { devices } = (await ok('get', '/auth/devices', 'customer')).data;
    list(obj<RecognizedDevice>(recognizedDevice))(devices, 'devices');
    const details = (await ok('get', `/auth/devices/${devices[0].id}`, 'customer')).data.device;
    obj<DeviceDetails>({ ...recognizedDevice, sessions: list(session) })(details, 'device');
  });

  it('profile and addresses', async () => {
    const profile = await ok('get', '/users/profile', 'customer');
    user(profile.user, 'user');
    bool(profile.hasPassword, 'hasPassword');
    completion(await ok('get', '/users/profile/completion', 'customer'), 'completion');
    const saved = await ok('post', '/users/addresses', 'customer', ADDRESS);
    address(saved.address, 'address');
    list(address)((await ok('get', '/users/addresses', 'customer')).addresses, 'addresses');
    addressId = saved.address.id;
  });

  it('products, for customers, sellers and admins', async () => {
    const page = await ok('get', '/products');
    paging(page, 'page');
    assert.equal(page.products.length, 2);
    list(product)(page.products, 'products');
    const { suggestions } = await ok('get', `/products/search-suggestions?search=${encodeURIComponent(page.products[0].title)}`);
    list(suggestion)(suggestions, 'suggestions');
    const details = await ok('get', `/products/${sellerProductId}`);
    product(details, 'product');
    assert.equal(details.seller.shopName, 'Gadget House');

    const saved = await ok('post', '/products', 'admin', adminPayload);
    obj(adminProductFields)(saved.data.product, 'saved');
    assert.equal(saved.data.product.costPrice, 400);

    const all = await ok('get', '/admin/products', 'admin');
    paging(all, 'page');
    assert.equal(all.products.length, 3);
    list(adminProduct)(all.products, 'admin products');
    adminProduct((await ok('get', `/admin/products/${sellerProductId}`, 'admin')).product, 'admin product');
    list(sellerProduct)((await ok('get', '/seller/products', 'seller')).products, 'seller products');
  });

  it('never send the cost price outside the admin pages', async () => {
    await Product_.updateMany({}, { costPrice: 123 });
    for (const [path, who] of [['/products'], [`/products/${productId}`], ['/seller/products', 'seller'], [`/seller/products/${sellerProductId}`, 'seller']] as [string, Who?][]) {
      assert.doesNotMatch(JSON.stringify(await ok('get', path, who)), /costPrice/, path);
    }
    const edited = await ok('put', `/products/${sellerProductId}`, 'seller', { stock: 30 });
    assert.doesNotMatch(JSON.stringify(edited), /costPrice/);
    sellerProduct(edited.product, 'saved by seller');
  });

  it('categories', async () => {
    list(category)(await ok('get', '/categories'), 'categories');
    const { categories } = await ok('get', '/categories/tree');
    list(category)(categories, 'tree');
    assert.ok(Array.isArray(categories[0].children));
    const details = await ok('get', '/categories/slug/home');
    category(details.category, 'category');
    list(obj(breadcrumb))(details.breadcrumbs, 'breadcrumbs');
    const products = await ok('get', '/categories/slug/home/products');
    paging(products, 'page');
    list(product)(products.products, 'products');
    facets(products.facets, 'facets');
    facets((await ok('get', '/products?facets=true')).facets, 'the shop’s facets');
    list(adminCategory)((await ok('get', '/admin/categories', 'admin')).categories, 'admin categories');
  });

  it('wishlist', async () => {
    await ok('post', '/wishlist/add', 'customer', { productId });
    const page = await ok('get', '/wishlist', 'customer');
    paging(page, 'page');
    const [item] = page.items as WishlistItem[];
    assert.equal(item.status, 'available');
    iso(item.addedAt, 'addedAt');
    product(item.product, 'product');
  });

  it('coupons and orders, for the customer, the seller and the admin', async () => {
    const { code } = (await issueWelcomeCoupon(customerId))!;
    list(coupon)((await ok('get', '/coupons/my-coupons', 'customer')).coupons, 'coupons');
    const items = [{ productId, quantity: 2 }, { productId: sellerProductId, quantity: 1 }];
    quote(await ok('post', '/coupons/validate', 'customer', { code, items }), 'quote');

    const placed = await ok('post', '/orders', 'customer', { items, addressId, paymentMethod: 'cod', couponCode: code });
    ownOrder(placed.order, 'order');
    orderId = placed.order.id;
    const mine = await ok('get', '/orders/my-orders', 'customer');
    paging(mine, 'page');
    list(ownOrder)(mine.orders, 'my orders');

    const shipped = await ok('patch', `/orders/${orderId}/status`, 'admin', { status: 'shipped', shipment: { courier: 'Pathao' } });
    adminOrder(shipped.order, 'shipped order');
    assert.equal(shipped.order.shipment.courier, 'Pathao');
    const all = await ok('get', '/orders', 'admin');
    assert.equal(all.orders.length, 1);
    list(adminOrder)(all.orders, 'admin orders');
    const sold = await ok('get', '/seller/orders', 'seller');
    assert.equal(sold.orders.length, 1);
    list(sellerOrder)(sold.orders, 'seller orders');
    sellerOrderDetails((await ok('get', `/seller/orders/${orderId}`, 'seller')).order, 'seller order');
    sellerOrderStats((await ok('get', '/seller/orders/stats', 'seller')).stats, 'seller order stats');
    const moved = await ok('patch', `/seller/orders/${orderId}/status`, 'seller', { status: 'out_for_delivery' });
    sellerOrderDetails(moved.order, 'moved seller order');
    list(sellerOrderEvent)((await ok('get', `/seller/orders/${orderId}/history`, 'seller')).history, 'seller order history');
    await ok('patch', `/seller/orders/${orderId}/status`, 'seller', { status: 'delivered' });
    const own = all.orders[0].fulfillments.find((f: { seller?: string }) => !f.seller);
    await ok('patch', `/orders/${orderId}/status`, 'admin', { status: 'delivered', fulfillmentId: own.id });
    adminOrder((await ok('patch', `/orders/${orderId}/payment`, 'admin', { status: 'paid' })).order, 'paid order');
    list(adminCoupon)((await ok('get', '/admin/coupons', 'admin')).coupons, 'admin coupons');
  });

  it('promo codes and the note to the seller', async () => {
    const form: SavePromoCodeRequest = {
      code: 'SAVE20', description: 'Eid', type: 'percentage', value: 20, maxDiscount: 500, minPurchase: 0, usageLimit: 10, perCustomerLimit: 1,
      newCustomersOnly: false, startDate: '2026-01-01', endDate: '2099-12-31', enabled: true, categories: [], products: [sellerProductId], sellers: [sellerId],
    };
    const created = await ok('post', '/admin/promo-codes', 'admin', form);
    promoCode(created.promoCode, 'created code');
    const url = `/admin/promo-codes/${created.promoCode.id}`;
    const items = [{ productId: sellerProductId, quantity: 1 }];
    quote(await ok('post', '/coupons/validate', 'customer', { code: 'SAVE20', items }), 'promo quote');
    const { order } = await ok('post', '/orders', 'customer', { items, addressId, paymentMethod: 'cod', couponCode: 'SAVE20', sellerNote: 'Please call first' });
    ownOrder(order, 'order with a note');
    sellerOrderDetails((await ok('get', `/seller/orders/${order.id}`, 'seller')).order, 'seller order with a note');
    const { notes, ...noteList } = await ok('get', '/seller/order-notes', 'seller');
    paging(noteList, 'page');
    obj({ all: num, open: num })(noteList.counts, 'note counts');
    assert.equal(notes.length, 1);
    list(obj<SellerOrderNote>({ id: str, orderNumber: str, createdAt: iso, status: fulfillmentStatus, customerName: str, customerAvatar: str, items: list(obj(sellerOrderItem)), note: str }))(notes, 'notes');
    const { overview } = await ok('get', '/admin/promo-codes/analytics', 'admin');
    assert.equal(overview.topCodes.length, 1);
    obj<PromoCodeOverview>({
      totalCodes: num, activeCodes: num, expiredCodes: num, orders: num, totalDiscount: num,
      topCodes: list(obj<TopPromoCode>({ id: str, code: str, state: oneOf('active', 'scheduled', 'expired', 'used_up', 'disabled'), orders: num, totalDiscount: num })),
    })(overview, 'overview');
    promoCode((await ok('get', url, 'admin')).promoCode, 'one code');
    promoCode((await ok('put', url, 'admin', { ...form, value: 25 })).promoCode, 'saved code');
    promoCode((await ok('patch', `${url}/status`, 'admin', { enabled: false })).promoCode, 'switched off');
    const all = await ok('get', '/admin/promo-codes', 'admin');
    paging(all, 'page');
    list(promoCode)(all.promoCodes, 'codes');
    const analytics = await ok('get', `${url}/analytics`, 'admin');
    paging(analytics, 'page');
    list(promoUsage)(analytics.usages, 'uses');
    obj({ orders: num, customers: num, totalDiscount: num, orderValue: num })(analytics.stats, 'stats');
    await ok('post', `/orders/${order.id}/cancel`, 'customer', { reason: 'changed_mind' });
  });

  it('cancelling, refunds and stock movements', async () => {
    const { order } = await ok('post', '/orders', 'customer', { items: [{ productId: sellerProductId, quantity: 2 }, { productId, quantity: 1 }], addressId, paymentMethod: 'cod' });
    const url = `/orders/${order.id}`;
    const items = [{ productId: sellerProductId, quantity: 1 }];
    ownOrder((await ok('post', `${url}/cancel`, 'customer', { reason: 'changed_mind', items })).order, 'partly cancelled');
    for (const status of ['confirmed', 'processing']) await ok('patch', `/seller${url}/status`, 'seller', { status });
    const fulfillmentId = order.fulfillments.find((f: Fulfillment) => f.seller).id;
    ownOrder((await ok('post', `${url}/cancellation-requests`, 'customer', { fulfillmentId, reason: 'wrong_product' })).order, 'asked');
    const waiting = await ok('get', '/admin/cancellation-requests', 'admin');
    paging(waiting, 'page');
    assert.equal(waiting.requests.length, 1);
    list(cancelRequestRecord)(waiting.requests, 'requests');
    sellerOrderDetails((await ok('post', `/seller${url}/cancellation-request`, 'seller', { decision: 'decline', answer: 'Already packed' })).order, 'declined');
    sellerOrderDetails((await ok('post', `/seller${url}/cancel`, 'seller', { reason: 'out_of_stock' })).order, 'cancelled by the seller');
    for (const status of ['shipped', 'delivered']) await ok('patch', `${url}/status`, 'admin', { status });
    const undone = await ok('post', `/admin${url}/cancel`, 'admin', { reason: 'seller_dispute', override: true, description: 'It arrived broken', items: [{ productId, quantity: 1 }] });
    adminOrder(undone.order, 'cancelled by an admin');
    const last = undone.order.cancellations.at(-1);
    assert.ok(last.refund);
    adminOrder((await ok('patch', `/admin${url}/cancellations/${last.id}/refund`, 'admin', { status: 'refunded' })).order, 'refunded');
    const { cancellations } = await ok('get', `${url}/cancellation-history`, 'customer');
    assert.equal(cancellations.length, 3);
    list(cancellation)(cancellations, 'history');
    const mine = await ok('get', '/orders/my-cancellations', 'customer');
    paging(mine, 'page');
    list(orderCancellation)(mine.cancellations, 'my cancellations');
    const all = await ok('get', '/admin/cancellations', 'admin');
    paging(all, 'page');
    num(all.openRequests, 'openRequests');
    num(all.openRefunds, 'openRefunds');
    list(cancellationRecord)(all.cancellations, 'all cancellations');
    for (const who of ['seller', 'admin'] as const) {
      const movements = await ok('get', `/${who}/inventory/transactions`, who);
      paging(movements, 'page');
      assert.ok(movements.transactions.length > 2);
      list(inventoryTransaction)(movements.transactions, 'stock movements');
    }
    // What a product remembers about cancellations stays inside.
    for (const [path, who] of [['/products'], ['/admin/products', 'admin'], ['/seller/products', 'seller']] as [string, Who?][]) {
      assert.doesNotMatch(JSON.stringify(await ok('get', path, who)), /restockRefs/, path);
    }
  });

  it('notifications', async () => {
    const page = await ok('get', '/notifications', 'customer');
    paging({ total: page.total, page: page.page, pages: page.pages }, 'page');
    assert.ok(page.notifications.length);
    list(notification)(page.notifications, 'notifications');
    notificationStats((await ok('get', '/notifications/stats', 'customer')).stats, 'stats');
    const { unread, latest } = await ok('get', '/notifications/unread-count', 'customer');
    num(unread, 'unread');
    notification(latest, 'latest');
    const read = await ok('patch', `/notifications/${latest.id}/read`, 'customer');
    notification(read.notification, 'notification');
    assert.equal(read.unread, unread - 1);
    notification((await ok('patch', `/notifications/${latest.id}/unread`, 'customer')).notification, 'notification');
    num((await ok('patch', '/notifications/mark-all-read', 'customer')).updated, 'updated');
    num((await ok('delete', `/notifications/${latest.id}`, 'customer')).unread, 'unread');
    num((await ok('delete', '/notifications/clear-all', 'customer')).deleted, 'deleted');
    await refused(404, 'NOT_FOUND', 'delete', `/notifications/${latest.id}`, 'customer');
    const draft = await ok('post', '/admin/messages', 'admin', {
      title: 'Winter sale',
      content: 'Up to **30% off** this week.\n- Phones\n- Laptops',
      category: 'promotional',
      channels: { inApp: true, email: false },
      audience: { type: 'roles', roles: ['customer'] },
      cta: { label: 'Shop now', link: '/shop' },
    });
    adminMessage(draft.message, 'message');
    recipientPreview(
      (await ok('post', '/admin/messages/preview-recipients', 'admin', { audience: { type: 'all' }, channels: { inApp: true, email: true }, category: 'general' })).preview,
      'preview',
    );
    list(obj({ id: str, name: str, email: str, role: str }))((await ok('get', '/admin/messages/recipients?q=example', 'admin')).users, 'users');
    const urgent = await ok('post', '/admin/messages', 'admin', {
      title: 'Planned maintenance',
      content: 'The site will be down for ten minutes tonight.',
      category: 'maintenance',
      channels: { inApp: true, email: false },
      audience: { type: 'roles', roles: ['customer'] },
    });
    adminMessage((await ok('post', `/admin/messages/${urgent.message.id}/send`, 'admin', { confirm: true })).message, 'message');
    const { processDueMessages } = await import('../src/services/adminMessages.ts');
    await processDueMessages();
    const history = await ok('get', '/admin/messages', 'admin');
    paging({ total: history.total, page: history.page, pages: history.pages }, 'page');
    list(messageSummary)(history.messages, 'messages');
    messageOverview(history.overview, 'overview');
    adminMessage((await ok('get', `/admin/messages/${urgent.message.id}`, 'admin')).message, 'message');
    const deliveries = await ok('get', `/admin/messages/${urgent.message.id}/deliveries`, 'admin');
    list(messageDelivery)(deliveries.deliveries, 'deliveries');
    assert.ok(deliveries.deliveries.length > 0);
    receivedMessage((await ok('get', `/messages/${urgent.message.id}`, 'customer')).message, 'message');
    num((await ok('patch', `/messages/${urgent.message.id}/read`, 'customer')).unread, 'unread');

    const emails = await ok('get', '/admin/email-logs?search=example', 'admin');
    paging({ total: emails.total, page: emails.page, pages: emails.pages }, 'page');
    list(emailLog)(emails.logs, 'logs');
    assert.ok(emails.logs.length > 0);
    emailLogDetail((await ok('get', `/admin/email-logs/${emails.logs[0].id}`, 'admin')).log, 'log');
    emailLogStats((await ok('get', '/admin/email-logs/statistics', 'admin')).stats, 'stats');
    await refused(403, 'FORBIDDEN', 'get', '/admin/email-logs', 'customer');
    await refused(404, 'NOT_FOUND', 'get', '/admin/email-logs/0123456789abcdef01234567', 'admin');
  });

  it('admin user management', async () => {
    const page = await ok('get', '/admin/users?sortBy=name&sortOrder=asc&limit=10', 'admin');
    paging({ total: page.total, page: page.page, pages: page.pages }, 'page');
    list(adminUser)(page.users, 'users');
    adminUserStats((await ok('get', '/admin/users/stats', 'admin')).stats, 'stats');
    adminUserDetail((await ok('get', `/admin/users/${customerId}`, 'admin')).user, 'user');
    const blocked = await ok('patch', `/admin/users/${customerId}/block`, 'admin', { reason: 'Checking the contract' });
    adminUserDetail(blocked.user, 'user');
    adminUserStats(blocked.stats, 'stats');
    str(blocked.message, 'message');
    adminUserDetail((await ok('patch', `/admin/users/${customerId}/unblock`, 'admin')).user, 'user');
    // Blocking signed the customer out: the next tests need them signed in.
    tokens.customer = (await ok('post', '/auth/login', undefined, { email: 'customer@example.com', password: PASSWORD })).data.accessToken;
    await refused(403, 'FORBIDDEN', 'get', '/admin/users', 'customer');
    await refused(404, 'NOT_FOUND', 'get', '/admin/users/0123456789abcdef01234567', 'admin');
  });

  it('chat', async () => {
    const started = await ok('post', '/chat/conversations', 'customer', { sellerId, productId: sellerProductId });
    conversationDetail(started.conversation, 'conversation');
    bool(started.created, 'created');
    const id = started.conversation.id;
    const sent = await ok('post', `/chat/conversations/${id}/messages`, 'customer', { content: 'Is it in stock?', clientId: 'c-1', productId: sellerProductId });
    chatMessage(sent.message, 'message');
    conversation(sent.conversation, 'conversation');
    const page = await ok('get', '/chat/conversations', 'seller');
    paging({ total: page.total, page: page.page, pages: page.pages }, 'page');
    list(conversation)(page.conversations, 'conversations');
    conversationDetail((await ok('get', `/chat/conversations/${id}`, 'seller')).conversation, 'conversation');
    const messages = await ok('get', `/chat/conversations/${id}/messages`, 'seller');
    list(chatMessage)(messages.messages, 'messages');
    bool(messages.hasMore, 'hasMore');
    chatUnread((await ok('get', '/chat/unread-count', 'seller')).unread, 'unread');
    const read = await ok('patch', `/chat/conversations/${id}/read`, 'seller');
    num(read.read, 'read');
    chatUnread(read.unread, 'unread');
    conversationDetail((await ok('patch', `/chat/conversations/${id}/close`, 'seller')).conversation, 'conversation');
    await refused(409, 'CONFLICT', 'post', `/chat/conversations/${id}/messages`, 'customer', { content: 'Hello?' });
    await refused(404, 'NOT_FOUND', 'get', '/chat/conversations/0123456789abcdef01234567', 'customer');
  });

  it('seller center, seller review, dashboard and the home page', async () => {
    const overview = await ok('get', '/seller/overview', 'seller');
    sellerInfo(overview.seller, 'seller');
    list(sellerOrder)(overview.recentOrders, 'recentOrders');

    // One of the seller's products runs low: the alert and the list of what needs restocking.
    const [stocked] = (await ok('get', '/seller/products?limit=1', 'seller')).products;
    await ok('patch', `/seller/products/${stocked.id}/low-stock-threshold`, 'seller', { lowStockThreshold: 10_000 });
    let alerts: { id: string }[] = [];
    for (let i = 0; i < 100 && !alerts.length; i++) {
      await new Promise((r) => setTimeout(r, 30));
      ({ alerts } = await ok('get', '/seller/inventory-alerts', 'seller'));
    }
    assert.ok(alerts.length);
    list(inventoryAlert)(alerts, 'alerts');
    inventoryAlert((await ok('patch', `/seller/inventory-alerts/${alerts[0].id}/read`, 'seller')).alert, 'alert');
    inventoryAlertSummary((await ok('get', '/seller/inventory-alerts/summary', 'seller')).summary, 'summary');
    const restock = await ok('get', '/seller/inventory-alerts/products', 'seller');
    assert.ok(restock.products.length);
    list(inventoryAlertProduct)(restock.products, 'products');

    const review = await ok('get', '/admin/sellers?status=approved', 'admin');
    assert.equal(review.sellers.length, 1);
    list(sellerApplication)(review.sellers, 'sellers');
    const stats = await ok('get', '/admin/dashboard/stats?range=7d', 'admin');
    iso(stats.generatedAt, 'generatedAt');
    assert.ok(stats.recentOrders.some((o: { id: string }) => o.id === orderId));

    await Banner_.create({ placement: 'hero', title: 'Sale', image: 'https://example.com/b.jpg' });
    await Testimonial_.create({ name: 'Rahim', text: 'Great' });
    list(banner)(await ok('get', '/banners?placement=hero'), 'banners');
    list(testimonial)(await ok('get', '/testimonials'), 'testimonials');
    str((await ok('post', '/newsletter', undefined, { email: 'reader@example.com' })).message, 'message');
  });
});

// ---------- Errors ----------

describe('errors all have the same format', () => {
  it('validation: each field with its message', async () => {
    const { errors } = await refused(400, 'VALIDATION_ERROR', 'post', '/auth/login', undefined, { email: 'nope' });
    str(errors?.email, 'errors.email');
    str(errors?.password, 'errors.password');
  });

  it('unauthorized, forbidden, not found and conflict', async () => {
    await refused(401, 'NO_TOKEN', 'get', '/orders/my-orders');
    await refused(401, 'INVALID_CREDENTIALS', 'post', '/auth/login', undefined, { email: 'customer@example.com', password: 'Wrong1234' });
    await refused(403, 'FORBIDDEN', 'get', '/admin/products', 'customer');
    await refused(404, 'NOT_FOUND', 'get', '/no-such-page');
    await refused(404, 'PRODUCT_NOT_FOUND', 'get', `/products/${new mongoose.Types.ObjectId()}`);
    await refused(409, 'DUPLICATE_SKU', 'post', '/products', 'admin', adminPayload);
  });

  it('a body that is not JSON', async () => {
    const res = await request(app).post('/api/v1/auth/login').set('Content-Type', 'application/json').send('{"email":');
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'BAD_REQUEST');
    noSecrets(res.body);
  });

  it('an internal error tells the visitor nothing about the server', async (t) => {
    const log = t.mock.method(console, 'error', () => {});
    t.mock.method(Banner_, 'find', () => {
      throw new Error('connect ECONNREFUSED mongodb://admin:hunter2@db.internal');
    });
    const body = await refused(500, 'INTERNAL_ERROR', 'get', '/banners');
    assert.doesNotMatch(JSON.stringify(body), /mongodb|hunter2|ECONN/);
    assert.equal(log.mock.callCount(), 1, 'but it is in the server log');
  });
});
