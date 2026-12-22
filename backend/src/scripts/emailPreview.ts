// Shows what the emails look like, with made-up data. No database needed.
//   npm run email:preview                                        every email as a page in backend/email-previews
//   npm run email:preview -- --send you@example.com              sends the welcome email for real (SMTP test)
//   npm run email:preview -- --send you@example.com orderShipped …or another one from the list
import 'dotenv/config';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { sendMail } from '../config/mailer.ts';
import { EMAIL_RE } from '../validators/commonValidator.ts';
import { verificationCodeEmail, passwordResetCodeEmail, twoStepCodeEmail } from '../views/emails/authEmails.ts';
import { renderEmail, type RenderedEmail } from '../views/emails/index.ts';
import type { CancellationEmailData } from '../views/emails/cancellationEmails.ts';
import type { OrderEmailData } from '../views/emails/orderEmails.ts';

const name = 'Rahim Ahmed';
const now = new Date();
const order: OrderEmailData = {
  name,
  orderId: '000000000000000000000000',
  orderNumber: 'SS-261213-48213',
  placedAt: now,
  items: [
    { title: 'Wireless Noise Cancelling Headphones', image: 'https://images.unsplash.com/photo-1505740420928-5e560c06d30e', price: 12990, quantity: 1 },
    { title: 'Classic Leather Watch', image: 'https://images.unsplash.com/photo-1523275335684-37898b6baf30', price: 3450, quantity: 2 },
    { title: 'A product without a public photo', image: '', price: 250, quantity: 1 },
  ],
  itemsTotal: 20140,
  shippingFee: 0,
  total: 20140,
  paymentMethod: 'cod',
  shippingAddress: { fullName: name, phone: '+8801712345678', street: 'House 12, Road 5', city: 'Dhaka', state: 'Dhaka', postalCode: '1212', country: 'Bangladesh' },
  at: now,
};
const inThreeDays = new Date(now.getTime() + 3 * 86_400_000).toISOString().slice(0, 10);
const shipment = { courier: 'Example Courier', trackingNumber: 'EX123456789', trackingUrl: 'https://example.com/track/EX123456789', estimatedDelivery: inThreeDays };

const part = { shopName: 'Gadget House', partOfOrder: true, orderCancelled: false };

const cancellation: CancellationEmailData = {
  name,
  to: 'customer',
  event: 'cancelled',
  orderId: order.orderId,
  orderNumber: order.orderNumber,
  items: order.items.slice(1, 2),
  reason: 'Product out of stock: The last one was damaged in our store',
  by: part.shopName,
  status: 'Partially cancelled',
  orderCancelled: false,
  at: now,
  total: 13240,
  refund: null,
};
const refund = { status: 'pending' as const, amount: 6900, reference: '' };

const coupon = { code: 'WELCOME-7KX92PAB', percent: 10, maxDiscount: 500, minPurchase: 1000, expiresAt: new Date(now.getTime() + 30 * 86_400_000) };

const samples: Record<string, RenderedEmail> = {
  welcome: renderEmail('welcome', { name, coupon }),
  welcomeNoCoupon: renderEmail('welcome', { name }),
  welcomeSeller: renderEmail('welcome', { name, shopName: 'Rahim Electronics', coupon }),
  sellerWelcome: renderEmail('sellerWelcome', { name, shopName: 'Rahim Electronics' }),
  verificationCode: verificationCodeEmail({ name, otp: '123456', expiresInMinutes: 10, role: 'customer' }),
  passwordResetCode: passwordResetCodeEmail({ name, otp: '123456', expiresInMinutes: 10 }),
  twoStepSignIn: twoStepCodeEmail({ name, otp: '123456', expiresInMinutes: 5, purpose: 'login' }),
  twoStepSetup: twoStepCodeEmail({ name, otp: '123456', expiresInMinutes: 5, purpose: 'enable' }),
  orderConfirmation: renderEmail('orderConfirmation', order),
  orderConfirmationFreeDelivery: renderEmail('orderConfirmation', { ...order, shippingDiscount: 60, couponCode: 'FREESHIP', sellerNote: 'Please pack the watch carefully.\nCall me before delivery.' }),
  orderConfirmationCoupon: renderEmail('orderConfirmation', { ...order, discount: 500, couponCode: coupon.code, total: 19640 }),
  backInStock: renderEmail('backInStock', { name, productId: order.orderId, title: order.items[0].title, image: order.items[0].image ?? '', subscription: order.orderId, round: 1 }),
  lowStockForSeller: renderEmail('stockAlert', { name: 'Karim', productId: order.orderId, title: order.items[0].title, image: order.items[0].image ?? '', sku: 'NOISE-W-01', stock: 4, threshold: 5, round: 1 }),
  soldOutForSeller: renderEmail('stockAlert', { name: 'Karim', productId: order.orderId, title: order.items[0].title, image: order.items[0].image ?? '', sku: 'NOISE-W-01', stock: 0, threshold: 5, round: 2 }),
  priceDrop: renderEmail('priceDrop', { name, userId: order.orderId, savedIn: 'wishlist', productId: order.orderId, title: order.items[0].title, image: order.items[0].image ?? '', previousPrice: 85000, currentPrice: 75000, discountPercentage: 11.76 }),
  savedLowStock: renderEmail('savedLowStock', { name, userId: order.orderId, savedIn: 'cart', productId: order.orderId, title: order.items[0].title, image: order.items[0].image ?? '', stock: 3 }),
  offer: renderEmail('notice', { name, type: 'promotion', preference: 'promotionalOffers', title: 'Winter sale: up to 30% off', message: 'Warm clothes, heaters and blankets cost less until Friday.', link: '/shop' }),
  adminMessage: renderEmail('adminMessage', {
    messageId: '665f1c2b9a1e4b0012345678',
    userId: '665f1c2b9a1e4b0012345679',
    name,
    category: 'promotional',
    preference: 'promotionalOffers',
    title: 'Eid sale starts tonight',
    subject: 'Our Eid sale starts tonight',
    content: 'Up to **40% off** on phones and laptops.\n\n- Free delivery over ৳2,000\n- Easy returns within 7 days\n\nSee the [full list](/shop?sale=eid) before it ends.',
    cta: { label: 'Shop the sale', link: '/shop?sale=eid' },
  }),
  reviewForSeller: renderEmail('notice', { name: 'Karim', type: 'new_review', preference: 'sellerCustomers', title: 'New 5-star review', message: '“Wireless Headphones”: Great sound, fast delivery.', link: '/store/gadget-house?tab=reviews' }),
  newOrderForSeller: renderEmail('newOrder', {
    name: 'Karim',
    orderId: order.orderId,
    orderNumber: order.orderNumber,
    placedAt: now,
    items: order.items.slice(0, 1),
    subtotal: 12990,
    customerName: name,
    city: 'Dhaka',
    paymentMethod: 'cod',
    sellerNote: 'Please pack it carefully.\nCall me before delivery.',
  }),
  orderShipped: renderEmail('orderShipped', { ...order, shipment }),
  orderShippedNoTracking: renderEmail('orderShipped', order),
  orderDelivered: renderEmail('orderStatus', { ...order, paid: true, status: 'delivered' }),
  orderCancelled: renderEmail('orderStatus', { ...order, status: 'cancelled' }),
  packageShipped: renderEmail('packageUpdate', { ...order, ...part, shipment, items: order.items.slice(0, 1), previousStatus: 'packed', status: 'shipped' }),
  packageCancelled: renderEmail('packageUpdate', {
    ...order,
    ...part,
    items: order.items.slice(1, 2),
    total: 13240,
    previousStatus: 'confirmed',
    status: 'cancelled',
    cancelReason: 'The last one was damaged in our store',
  }),
  itemsCancelled: renderEmail('cancellation', cancellation),
  orderCancelledByCustomer: renderEmail('cancellation', { ...cancellation, by: '', reason: 'Changed my mind', status: 'Cancelled', orderCancelled: true, refund, items: order.items }),
  cancelledForSeller: renderEmail('cancellation', { ...cancellation, name: 'Karim', to: 'seller', by: 'The customer', reason: 'Changed my mind', status: 'Cancelled' }),
  cancelRequestForSeller: renderEmail('cancellation', { ...cancellation, name: 'Karim', to: 'seller', event: 'asked', reason: 'Wrong product ordered', status: 'Processing' }),
  cancelRequestDeclined: renderEmail('cancellation', { ...cancellation, event: 'declined', reason: 'Wrong product ordered', status: 'Packed', answer: 'The parcel is already with the courier' }),
  refundSent: renderEmail('cancellation', { ...cancellation, event: 'refunded', refund: { status: 'refunded', amount: 6900, reference: 'BKASH-8F3K2' } }),
  paymentConfirmation: renderEmail('paymentConfirmation', { ...order, paid: true }),
  passwordChanged: renderEmail('securityAlert', { name, event: 'password_changed', at: now }),
  emailChanged: renderEmail('securityAlert', { name, event: 'email_changed', at: now, newEmail: 'ne***@example.com' }),
  googleLinked: renderEmail('securityAlert', { name, event: 'google_linked', at: now }),
  newDevice: renderEmail('securityAlert', {
    name,
    event: 'new_device',
    at: now,
    device: { browser: 'Chrome', os: 'Windows', type: 'desktop', ip: '203.0.113.5', location: 'Dhaka, Bangladesh' },
  }),
  signInPaused: renderEmail('securityAlert', { name, event: 'sign_in_paused', at: now, attempts: 5, minutes: 15 }),
  twoStepOn: renderEmail('securityAlert', { name, event: 'two_factor_enabled', at: now }),
  twoStepOff: renderEmail('securityAlert', { name, event: 'two_factor_disabled', at: now }),
};

const args = process.argv.slice(2);
if (args[0] === '--send') {
  const [, to = '', which = 'welcome'] = args;
  if (!EMAIL_RE.test(to) || !Object.hasOwn(samples, which)) {
    console.error(`Usage: npm run email:preview -- --send you@example.com [${Object.keys(samples).join(' | ')}]`);
    process.exit(1);
  }
  try {
    await sendMail({ to, ...samples[which] });
    console.log(`✅ The mail server accepted "${which}" for ${to}. Check the inbox (and the spam folder).`);
  } catch (err) {
    console.error('❌ Not sent:', (err as Error).message);
    process.exitCode = 1;
  }
  // The SMTP connection is closed with the process.
} else {
  const dir = path.resolve(import.meta.dirname, '../../email-previews');
  await mkdir(dir, { recursive: true });
  for (const [file, mail] of Object.entries(samples)) {
    await writeFile(path.join(dir, `${file}.html`), mail.html);
    await writeFile(path.join(dir, `${file}.txt`), `Subject: ${mail.subject}\n\n${mail.text}\n`);
  }
  console.log(`${Object.keys(samples).length} emails written to ${dir}. Open the .html files in a browser.`);
}
