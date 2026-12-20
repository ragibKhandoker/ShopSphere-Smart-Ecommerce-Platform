import {
  Boxes,
  ClipboardCheck,
  CreditCard,
  Gift,
  Heart,
  Megaphone,
  MessageSquareText,
  Package,
  PackageCheck,
  ShieldCheck,
  ShoppingBag,
  TrendingDown,
  UserRound,
  UsersRound,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import type { NotificationChannel, NotificationPreferenceCategory, NotificationPreferences, UpdateNotificationPreferencesRequest } from '../types/notification.ts';

// What each setting on /settings/notifications is called and covers. Which of them an account has, and their
// values, come from the server.

export interface SettingInfo {
  label: string;
  text: string;
  icon: LucideIcon;
}

export const SETTINGS: Record<NotificationPreferenceCategory, SettingInfo> = {
  orderUpdates: { label: 'Order updates', text: 'Placed, confirmed, shipped, delivered and cancelled orders.', icon: Package },
  paymentUpdates: { label: 'Payment updates', text: 'Payments we received and refunds we sent.', icon: CreditCard },
  priceDropAlerts: { label: 'Price-drop alerts', text: 'Something in your cart or wishlist gets cheaper, also when a flash sale starts.', icon: TrendingDown },
  backInStockAlerts: { label: 'Back-in-stock alerts', text: 'A sold-out product you asked about is available again.', icon: PackageCheck },
  wishlistUpdates: { label: 'Wishlist updates', text: 'Something in your cart or wishlist is almost sold out.', icon: Heart },
  messages: { label: 'Messages and answers', text: 'A shop writes to you, or answers your product question.', icon: MessageSquareText },
  promotionalOffers: { label: 'Promotional offers', text: 'Sales, coupons and campaigns. Only if you want them.', icon: Megaphone },
  referralUpdates: { label: 'Referrals and rewards', text: 'A friend joins or shops, and the coupons you get for it.', icon: Gift },
  securityAlerts: { label: 'Security alerts', text: 'Sign-ins from a new device and two-step sign-in.', icon: ShieldCheck },
  accountUpdates: { label: 'Account updates', text: 'Changes to your profile, and important news about ShopSphere.', icon: UserRound },
  sellerOrders: { label: 'Shop orders', text: 'New orders, cancellations and cancellation requests.', icon: ClipboardCheck },
  sellerInventory: { label: 'Inventory', text: 'A product is running low or sold out.', icon: Boxes },
  sellerProducts: { label: 'Products', text: 'Our team approved, changed, hid or deleted one of your products.', icon: ShoppingBag },
  sellerCustomers: { label: 'Customer activity', text: 'Messages, product questions, reviews, ratings and new followers.', icon: UsersRound },
  sellerSales: { label: 'Sales and payments', text: 'A customer’s payment for your order has arrived.', icon: Wallet },
};

export const SHOPPING: NotificationPreferenceCategory[] = ['orderUpdates', 'paymentUpdates', 'priceDropAlerts', 'backInStockAlerts', 'wishlistUpdates', 'messages', 'promotionalOffers', 'referralUpdates', 'securityAlerts', 'accountUpdates'];
export const SELLING: NotificationPreferenceCategory[] = ['sellerOrders', 'sellerInventory', 'sellerProducts', 'sellerCustomers', 'sellerSales'];

/** "Disable all" leaves these on: they are about the safety of the account. Their own switch still works. */
const ESSENTIAL: readonly NotificationPreferenceCategory[] = ['securityAlerts'];

/** What "Enable all" or "Disable all" has to change on one channel; null when it is all like that already. */
export const bulkChanges = (prefs: NotificationPreferences, channel: NotificationChannel, on: boolean): UpdateNotificationPreferencesRequest | null => {
  const names = (Object.keys(prefs) as NotificationPreferenceCategory[]).filter((c) => prefs[c]![channel] !== on && (on || !ESSENTIAL.includes(c)));
  return names.length ? Object.fromEntries(names.map((c) => [c, { [channel]: on }])) : null;
};

/** The settings with these changes; everything else as it was. */
export const withChanges = (prefs: NotificationPreferences, changes: UpdateNotificationPreferencesRequest): NotificationPreferences => {
  const next = { ...prefs };
  for (const name of Object.keys(changes) as NotificationPreferenceCategory[]) {
    const now = next[name];
    if (now) next[name] = { ...now, ...changes[name] };
  }
  return next;
};

/** The current values of exactly the switches that `changes` names, e.g. to put them back. */
export const valuesOf = (prefs: NotificationPreferences, changes: UpdateNotificationPreferencesRequest): UpdateNotificationPreferencesRequest =>
  Object.fromEntries(
    (Object.keys(changes) as NotificationPreferenceCategory[]).map((name) => [
      name,
      Object.fromEntries((Object.keys(changes[name]!) as NotificationChannel[]).map((channel) => [channel, prefs[name]?.[channel]])),
    ]),
  );
