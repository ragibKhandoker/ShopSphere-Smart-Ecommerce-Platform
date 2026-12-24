import type {
  AdminDeletionDetail,
  AdminDeletionQuery,
  AdminDeletionRequest,
  AdminDeletionStats,
  ClosureCheck,
  ClosureDependency,
  ClosureReason,
  ClosureStatus,
  DeletionStatus,
  DeletionStep,
  PendingDeletionInfo,
} from '@shopsphere/shared';
import mongoose from 'mongoose';
import { accountPrivacyConfig } from '../config/accountPrivacy.ts';
import AccountDeletion, { DELETION_STEPS } from '../models/AccountDeletion.ts';
import Conversation from '../models/Conversation.ts';
import { forgetAssistantDataOf } from './assistant/assistantService.ts';
import { forgetChatFlagsOf } from './chatFlags/upkeep.ts';
import Coupon from '../models/Coupon.ts';
import EmailJob from '../models/EmailJob.ts';
import EmailVerification from '../models/EmailVerification.ts';
import Notification from '../models/Notification.ts';
import NotificationPreference from '../models/NotificationPreference.ts';
import Order from '../models/Order.ts';
import PasswordReset from '../models/PasswordReset.ts';
import PendingRegistration from '../models/PendingRegistration.ts';
import Product from '../models/Product.js';
import ProfilePhoto from '../models/ProfilePhoto.ts';
import ProductInteraction from '../models/ProductInteraction.ts';
import RecentSearch from '../models/RecentSearch.ts';
import RefreshToken from '../models/RefreshToken.ts';
import Review from '../models/Review.ts';
import StoreFollow from '../models/StoreFollow.ts';
import { StoreDailyViews, StoreVisit } from '../models/StoreVisit.ts';
import Cart from '../models/Cart.ts';
import ContactInquiry from '../models/ContactInquiry.ts';
import StockNotification from '../models/StockNotification.ts';
import Subscriber from '../models/Subscriber.js';
import TwoFactorChallenge from '../models/TwoFactorChallenge.ts';
import User from '../models/User.js';
import UserDevice from '../models/UserDevice.ts';
import UserGuideProgress from '../models/UserGuideProgress.ts';
import UserOnboarding from '../models/UserOnboarding.ts';
import PushDevice from '../models/PushDevice.ts';
import Wishlist from '../models/Wishlist.ts';
import type { BeforeJson } from '../utils/apiResponse.ts';
import { generateTicket, hashTicket } from '../utils/otp.ts';
import { recordAudit, redactAuditUser } from './auditLog.ts';
import { deleteExportsOf } from './dataExports.ts';
import { forgetReferralsOf } from './referralRewards.ts';
import { maskEmail, queueEmail } from './emailService.ts';
import { cleanupUploadedImages, type StoredImage } from './imageStorage.ts';
import { escapeRegex } from './productListing.ts';
import { forgetQuestionsOf } from './productQuestions.ts';
import { deleteReview } from './reviews.ts';
import { revokeAllSessions } from './sessionService.ts';

// Closing an account (docs/ACCOUNT_DATA.md).
//
//   closureCheck()       what stands in the way, and how the owner proves who they are
//   requestClosure()     after the checks: signed out everywhere, deleted after the grace period
//   pendingDeletion()    a sign-in to such an account is refused with a token that can cancel it
//   cancelClosure()      that token: the account is back as it was
//   removeAccount()      an admin removes the account: deleted at once, without the grace period
//   processDeletions()   the background job: deletes or anonymizes, step by step, again after a failure
//
// Orders, payments and refunds are kept (accounting, tax and the sellers' records), without the
// phone number and the note for sellers; the account itself becomes an anonymous "Deleted user".

const DAY_MS = 86_400_000;
type Id = mongoose.Types.ObjectId | string;
const oid = (id: Id) => new mongoose.Types.ObjectId(String(id));

/** Parts of an order that are still on their way: closing would leave them without an owner. */
const ACTIVE_PARTS = ['pending', 'confirmed', 'processing', 'packed', 'shipped', 'out_for_delivery', 'delivery_failed'];
const OPEN_REFUNDS = ['pending', 'processing', 'failed'];

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export interface AccountLike {
  _id: mongoose.Types.ObjectId;
  name: string;
  email: string;
  role: string;
  password?: string | null;
  twoFactorEnabled?: boolean;
  deletionScheduledAt?: Date | null;
  deletedAt?: Date | null;
}

// ---------- What stands in the way ----------

const ordersMatching = async (filter: Record<string, unknown>) => {
  const [count, some] = await Promise.all([
    Order.countDocuments(filter),
    Order.find(filter).sort({ createdAt: -1 }).limit(10).select('orderNumber').lean() as Promise<unknown> as Promise<{ orderNumber: string }[]>,
  ]);
  return { count, orderNumbers: some.map((o) => o.orderNumber) };
};

/** Everything that must be settled first. Finished orders never stand in the way. */
export const closureDependencies = async (user: AccountLike): Promise<ClosureDependency[]> => {
  const found: ClosureDependency[] = [];
  if (user.role === 'admin') {
    found.push({
      type: 'admin_account',
      title: 'Admin accounts can’t be closed here',
      message: 'Ask another admin to remove your admin access first. Your data can still be downloaded.',
      count: 1,
      orderNumbers: [],
      link: null,
    });
  }

  const mine = { user: user._id };
  const [open, refunds, unpaid, asked, selling] = await Promise.all([
    ordersMatching({ ...mine, $or: [{ status: { $in: ['placed', 'shipped'] } }, { 'fulfillments.status': { $in: ACTIVE_PARTS } }] }),
    ordersMatching({ ...mine, 'cancellations.refund.status': { $in: OPEN_REFUNDS } }),
    ordersMatching({ ...mine, status: 'delivered', paymentStatus: 'pending' }),
    ordersMatching({ ...mine, 'fulfillments.cancelRequest.status': 'open' }),
    user.role === 'seller'
      ? ordersMatching({ fulfillments: { $elemMatch: { seller: user._id, status: { $in: ACTIVE_PARTS } } } })
      : Promise.resolve({ count: 0, orderNumbers: [] }),
  ]);

  if (open.count) {
    found.push({
      type: 'open_orders',
      title: 'Orders on their way',
      message: `You have ${plural(open.count, 'order')} that ${open.count === 1 ? 'hasn’t' : 'haven’t'} been delivered yet. Wait for delivery, or cancel ${open.count === 1 ? 'it' : 'them'} from My orders, before closing your account.`,
      ...open,
      link: '/my-orders',
    });
  }
  if (refunds.count) {
    found.push({
      type: 'pending_refunds',
      title: 'Refunds not finished',
      message: `${plural(refunds.count, 'order')} still ${refunds.count === 1 ? 'has' : 'have'} a refund in progress. You can close your account once the money is back with you.`,
      ...refunds,
      link: '/my-orders',
    });
  }
  if (unpaid.count) {
    found.push({
      type: 'unpaid_orders',
      title: 'Payments outstanding',
      message: `${plural(unpaid.count, 'delivered order')} ${unpaid.count === 1 ? 'is' : 'are'} not marked as paid yet. Contact support if you have already paid.`,
      ...unpaid,
      link: '/my-orders',
    });
  }
  if (asked.count) {
    found.push({
      type: 'open_cancel_requests',
      title: 'Cancellation requests waiting',
      message: `A seller still has to answer your cancellation request on ${plural(asked.count, 'order')}.`,
      ...asked,
      link: '/my-orders',
    });
  }
  if (selling.count) {
    found.push({
      type: 'seller_orders',
      title: 'Orders your shop has to deliver',
      message: `Your shop has ${plural(selling.count, 'order')} to finish. Deliver or cancel ${selling.count === 1 ? 'it' : 'them'} so no customer is left waiting.`,
      ...selling,
      link: '/seller/orders',
    });
  }
  return found;
};

const RETAINED = [
  {
    title: 'Orders, payments and refunds',
    description: 'Kept for accounting, tax and the sellers’ records, with the name and address on each order. Your phone number and notes are removed from them.',
  },
  {
    title: 'Messages with shops',
    description: 'Stay with the shop you wrote to, shown as from “Deleted user”.',
  },
  {
    title: 'Policies you accepted',
    description: 'Which version of our policies was accepted and when, without your name or email address.',
  },
  {
    title: 'Record of the deletion',
    description: 'The dates of your request and of the deletion, without your name or email address.',
  },
];

const DELETED = [
  'Your profile: name, email address, phone number, date of birth and photo',
  'Saved addresses',
  'Password, two-step sign-in, devices and every session',
  'Cart, wishlist, recent searches, followed shops, back-in-stock requests and progress in the guides and the site tour',
  'Your reviews (product ratings are recalculated), unanswered product questions and helpful votes',
  'Your referral link, and the email addresses in your invitations',
  'Notifications, unused personal coupons and the newsletter subscription',
  'Data downloads and email history',
  'Messages you sent through the contact form',
];

const SELLER_DELETED = 'Your shop page, logo and banner; your products are taken off sale for good';

export const verificationFor = (user: AccountLike) => ({
  password: Boolean(user.password),
  emailCode: Boolean(user.twoFactorEnabled) || !user.password,
});

export const closureCheck = async (user: AccountLike): Promise<BeforeJson<ClosureCheck>> => {
  const { graceDays } = accountPrivacyConfig();
  const dependencies = await closureDependencies(user);
  return {
    canClose: dependencies.length === 0,
    dependencies,
    verification: verificationFor(user),
    graceDays,
    scheduledDeletionAt: new Date(Date.now() + graceDays * DAY_MS),
    retained: RETAINED,
    deleted: user.role === 'seller' ? [...DELETED, SELLER_DELETED] : DELETED,
  };
};

// ---------- Closing ----------

interface DeletionDoc {
  _id: mongoose.Types.ObjectId;
  user: mongoose.Types.ObjectId;
  role: string;
  status: DeletionStatus;
  reason: ClosureReason | null;
  requestedAt: Date;
  scheduledAt: Date;
  reminderSentAt: Date | null;
  cancelledAt: Date | null;
  completedAt: Date | null;
  attempts: number;
  lastErrorCode: string | null;
  steps: { step: DeletionStep; doneAt?: Date; count?: number }[];
  events: { type: string; at: Date; actor: string; admin?: mongoose.Types.ObjectId | { _id: mongoose.Types.ObjectId; name: string } | null; step?: DeletionStep; detail?: string }[];
  pausedProducts?: mongoose.Types.ObjectId[];
  notifyEmail?: string;
  notifyName?: string;
}

export const closureView = (d: DeletionDoc): BeforeJson<ClosureStatus> => ({
  status: d.status,
  requestedAt: d.requestedAt,
  scheduledDeletionAt: d.scheduledAt,
  cancelledAt: d.cancelledAt,
  completedAt: d.completedAt,
});

const emailData = (d: Pick<DeletionDoc, 'requestedAt' | 'scheduledAt'>, name: string) => ({
  name,
  requestedAt: d.requestedAt,
  scheduledAt: d.scheduledAt,
  graceDays: Math.max(0, Math.round((d.scheduledAt.getTime() - d.requestedAt.getTime()) / DAY_MS)),
});

export type ClosureResult = { ok: true; closure: DeletionDoc } | { ok: false; problem: 'pending' | 'gone' };

/**
 * Closes the account of `user`, whose identity and dependencies the controller has just checked.
 * Signs it out everywhere; a seller's products go off sale until the deletion (or a cancellation).
 */
export const requestClosure = async (
  user: AccountLike,
  { reason, reasonText }: { reason?: ClosureReason; reasonText?: string },
): Promise<ClosureResult> => {
  const { graceDays } = accountPrivacyConfig();
  const now = new Date();
  const scheduledAt = new Date(now.getTime() + graceDays * DAY_MS);

  let doc;
  try {
    doc = await AccountDeletion.create({
      user: user._id,
      role: user.role,
      status: 'pending',
      open: true,
      reason: reason ?? null,
      reasonText: reason === 'other' ? (reasonText ?? '').trim() : '',
      requestedAt: now,
      scheduledAt,
      notifyEmail: user.email,
      notifyName: user.name,
      events: [{ type: 'requested', at: now, actor: 'user' }],
    });
  } catch (err) {
    if ((err as { code?: number }).code === 11000) return { ok: false, problem: 'pending' };
    throw err;
  }

  const marked = await User.updateOne({ _id: user._id, deletionScheduledAt: null, deletedAt: null }, { $set: { deletionScheduledAt: scheduledAt } });
  if (!marked.modifiedCount) {
    // Closed or deleted a moment ago by another request.
    await AccountDeletion.deleteOne({ _id: doc._id });
    return { ok: false, problem: 'pending' };
  }

  await revokeAllSessions(user._id, 'account_closed');

  if (user.role === 'seller') {
    const live = (await Product.find({ seller: user._id, status: { $nin: ['draft', 'archived'] } }).select('_id').lean()) as { _id: mongoose.Types.ObjectId }[];
    if (live.length) {
      const ids = live.map((p) => p._id);
      await Product.updateMany({ _id: { $in: ids } }, { $set: { status: 'draft' } });
      await AccountDeletion.updateOne({ _id: doc._id }, { $set: { pausedProducts: ids } });
    }
  }

  await queueEmail({
    key: `closure:${doc._id}:requested`,
    to: user.email,
    template: 'closureRequested',
    data: emailData({ requestedAt: now, scheduledAt }, user.name),
    user: user._id,
  });
  if (graceDays === 0) setImmediate(() => void processDeletions());
  return { ok: true, closure: doc.toObject() as unknown as DeletionDoc };
};

export const latestClosure = async (userId: Id) =>
  (await AccountDeletion.findOne({ user: userId }).sort({ requestedAt: -1 }).lean()) as DeletionDoc | null;

/** Cancellable: waiting, and no step of the deletion has run yet. */
const restorable: Record<string, unknown> = { status: 'pending', attempts: 0, 'steps.0': { $exists: false } };

/**
 * For a sign-in to an account that is waiting to be deleted, once its password (and code) were right:
 * the details for the page that offers to cancel. The token works for a few minutes, once.
 */
export const pendingDeletion = async (user: AccountLike): Promise<BeforeJson<PendingDeletionInfo>> => {
  const { restoreTokenMinutes } = accountPrivacyConfig();
  const token = generateTicket();
  const doc = (await AccountDeletion.findOneAndUpdate(
    { user: user._id, open: true, ...restorable },
    { $set: { restoreTicketHash: hashTicket(token), restoreTicketExpiresAt: new Date(Date.now() + restoreTokenMinutes * 60_000) } },
    { returnDocument: 'after' },
  ).lean()) as DeletionDoc | null;
  return {
    scheduledDeletionAt: doc?.scheduledAt ?? user.deletionScheduledAt ?? new Date(),
    // Empty: the deletion has started and can no longer be stopped.
    restoreToken: doc ? token : '',
    restoreTokenMinutes,
    email: maskEmail(user.email),
  };
};

/** Cancels with the token from a refused sign-in. Null: the token is wrong, used or too old. */
export const cancelClosure = async (restoreToken: string) => {
  const now = new Date();
  const doc = (await AccountDeletion.findOneAndUpdate(
    { restoreTicketHash: hashTicket(restoreToken), restoreTicketExpiresAt: { $gt: now }, open: true, ...restorable },
    {
      $set: { status: 'cancelled', cancelledAt: now },
      $unset: { open: 1, restoreTicketHash: 1, restoreTicketExpiresAt: 1, notifyEmail: 1, notifyName: 1 },
      $push: { events: { type: 'cancelled', at: now, actor: 'user' } },
    },
    { returnDocument: 'after' },
  ).lean()) as DeletionDoc | null;
  if (!doc) return null;

  const user = (await User.findOneAndUpdate({ _id: doc.user, deletedAt: null }, { $set: { deletionScheduledAt: null } }, { returnDocument: 'after' })
    .select('name email')
    .lean()) as { name: string; email: string } | null;
  if (doc.pausedProducts?.length) {
    await Product.updateMany({ _id: { $in: doc.pausedProducts }, seller: doc.user, status: 'draft' }, { $set: { status: 'active' } });
  }
  if (!user) return null;
  await queueEmail({
    key: `closure:${doc._id}:cancelled`,
    to: user.email,
    template: 'closureCancelled',
    data: emailData(doc, user.name),
    user: doc.user,
  });
  return { email: maskEmail(user.email), userId: String(doc.user) };
};

// ---------- Reminders ----------

/** "Your account will be deleted in N days", once, when that many days are left. */
export const sendDeletionReminders = async (now = new Date()) => {
  const { reminderDays } = accountPrivacyConfig();
  if (!reminderDays) return 0;
  const due = (await AccountDeletion.find({
    status: 'pending',
    reminderSentAt: null,
    scheduledAt: { $gt: now, $lte: new Date(now.getTime() + reminderDays * DAY_MS) },
  })
    .select('+notifyEmail +notifyName')
    .limit(200)
    .lean()) as unknown as DeletionDoc[];

  let sent = 0;
  for (const d of due) {
    // A grace period shorter than the reminder: the confirmation said it all already.
    if (d.scheduledAt.getTime() - d.requestedAt.getTime() <= reminderDays * DAY_MS) {
      await AccountDeletion.updateOne({ _id: d._id }, { $set: { reminderSentAt: now } });
      continue;
    }
    const claimed = await AccountDeletion.updateOne(
      { _id: d._id, reminderSentAt: null, status: 'pending' },
      { $set: { reminderSentAt: now }, $push: { events: { type: 'reminder_sent', at: now, actor: 'system' } } },
    );
    if (!claimed.modifiedCount || !d.notifyEmail) continue;
    await queueEmail({
      key: `closure:${d._id}:reminder`,
      to: d.notifyEmail,
      template: 'closureReminder',
      data: emailData(d, d.notifyName ?? ''),
      user: d.user,
    });
    sent += 1;
  }
  return sent;
};

// ---------- Deletion ----------

interface StepContext {
  userId: mongoose.Types.ObjectId;
  /** The address the account had when it was closed. */
  email: string;
  now: Date;
}

const deleted = (r: { deletedCount?: number }) => r.deletedCount ?? 0;
const changed = (r: { modifiedCount?: number }) => r.modifiedCount ?? 0;

/** Every step can run again: it only finds what is still there. */
const STEPS: Record<DeletionStep, (ctx: StepContext) => Promise<number>> = {
  sessions: async ({ userId }) =>
    deleted(await RefreshToken.deleteMany({ user: userId })) + deleted(await UserDevice.deleteMany({ user: userId })) + deleted(await PushDevice.deleteMany({ userId })),

  security: async ({ userId, email }) => {
    const results = await Promise.all([
      TwoFactorChallenge.deleteMany({ user: userId }),
      PasswordReset.deleteMany({ $or: [{ user: userId }, { email }] }),
      EmailVerification.deleteMany({ user: userId }),
      PendingRegistration.deleteMany({ email }),
    ]);
    return results.reduce((n, r) => n + deleted(r), 0);
  },

  shopping: async ({ userId, email }) => {
    // First, so that the coupons it takes back are deleted below.
    const referrals = await forgetReferralsOf(userId, email);
    const results = await Promise.all([
      Wishlist.deleteMany({ userId }),
      Cart.deleteMany({ userId }),
      RecentSearch.deleteMany({ userId }),
      UserGuideProgress.deleteMany({ userId }),
      UserOnboarding.deleteMany({ userId }),
      ProductInteraction.deleteMany({ user: userId }),
      StoreFollow.deleteMany({ user: userId }),
      // Used coupons stay: their orders point to them.
      Coupon.deleteMany({ user: userId, usedCount: 0 }),
      Subscriber.deleteMany({ email }),
      StockNotification.deleteMany({ $or: [{ user: userId }, { email }] }),
    ]);
    // First what was kept of their flagged conversations (docs/FLAGGED_CHATS.md): it is found through the conversations.
    await forgetChatFlagsOf(userId);
    // Conversations with the shopping assistant (docs/AI_TOOL_BASED_ANSWERS.md).
    const assistant = await forgetAssistantDataOf(userId);
    return results.reduce((n, r) => n + deleted(r), referrals + assistant);
  },

  // One by one, so every product's rating is worked out again without them.
  reviews: async ({ userId }) => {
    const reviews = (await Review.find({ user: userId }).select('product').lean()) as unknown as { product: mongoose.Types.ObjectId }[];
    let n = 0;
    for (const r of reviews) if (await deleteReview(String(userId), String(r.product))) n += 1;
    // Product questions: unanswered ones and helpful votes go; answered ones stay without a name.
    return n + (await forgetQuestionsOf(userId));
  },

  // The messages stay with the other side, from "Deleted user"; the conversations end.
  messages: async ({ userId, email, now }) =>
    changed(await Conversation.updateMany({ participants: userId, status: 'active' }, { $set: { status: 'closed', closedAt: now, closedBy: userId } })) +
    // What they wrote through the contact form (docs/LEGAL_PAGES.md).
    deleted(await ContactInquiry.deleteMany({ $or: [{ user: userId }, { email }] })),

  // With the settings about them.
  notifications: async ({ userId }) =>
    deleted(await Notification.deleteMany({ user: userId })) + deleted(await NotificationPreference.deleteMany({ userId })),

  exports: async ({ userId }) => deleteExportsOf(userId),

  // Sellers: the products stay, archived, because orders show them; the shop and its photos go.
  store: async ({ userId }) => {
    const account = (await User.findById(userId).select('seller').lean()) as { seller?: { logo?: StoredImage; banner?: StoredImage } } | null;
    if (!account?.seller) return 0;
    const archived = changed(await Product.updateMany({ seller: userId, status: { $ne: 'archived' } }, { $set: { status: 'archived', isActive: false } }));
    const photos = [account.seller.logo, account.seller.banner].filter((p): p is StoredImage => Boolean(p));
    if (photos.length) await cleanupUploadedImages(photos, { checkReferences: false });
    const results = await Promise.all([
      StoreFollow.deleteMany({ seller: userId }),
      StoreVisit.deleteMany({ seller: userId }),
      StoreDailyViews.deleteMany({ seller: userId }),
    ]);
    await User.updateOne({ _id: userId }, { $unset: { seller: 1 } });
    return archived + photos.length + results.reduce((n, r) => n + deleted(r), 0);
  },

  // Kept for the records, without the phone number and the free-text note. The note can't be changed
  // through the model (it is immutable for everyone else), hence the collection.
  orders: async ({ userId }) =>
    changed(
      await Order.collection.updateMany(
        { user: userId, $or: [{ 'shippingAddress.phone': { $ne: 'Removed' } }, { sellerNote: { $nin: [null] } }] },
        { $set: { 'shippingAddress.phone': 'Removed', sellerNote: null } },
      ),
    ),

  emails: async ({ userId, email }) => deleted(await EmailJob.deleteMany({ $or: [{ user: userId }, { to: email }] })),

  profile: async ({ userId, now }) => {
    // The audit records stay (the history of what happened) but no longer name the person.
    await redactAuditUser(userId);
    const photo = deleted(await ProfilePhoto.deleteMany({ user: userId }));
    const result = await User.collection.updateOne(
      { _id: userId },
      {
        $set: {
          name: 'Deleted user',
          email: `deleted-${userId}@deleted.invalid`,
          phone: '',
          avatar: '',
          dateOfBirth: '',
          addresses: [],
          isEmailVerified: false,
          emailVerifiedAt: null,
          twoFactorEnabled: false,
          twoFactorMethod: null,
          twoFactorEnabledAt: null,
          isActive: false,
          lastSeenAt: null,
          deletionScheduledAt: null,
          deletedAt: now,
          updatedAt: now,
        },
        $unset: { password: '', googleId: '', phoneLookup: '', seller: '', notificationPreferences: '', welcomePending: '', referralCode: '', referredBy: '', referralJoinedAt: '', referralPending: '', blockReason: '', lockedUntil: '' },
      },
    );
    return photo + changed(result);
  },
};

/** Takes the next deletion that is due, so that no other server runs it as well. */
const claim = (now: Date) => {
  const { lockMs, maxDeletionAttempts } = accountPrivacyConfig();
  return AccountDeletion.findOneAndUpdate(
    {
      $or: [
        { status: 'pending', scheduledAt: { $lte: now } },
        // The server stopped in the middle.
        { status: 'processing', lockedUntil: { $lte: now } },
        // Tried again by itself a few times, after a pause; then it waits for an admin.
        { status: 'failed', attempts: { $lt: maxDeletionAttempts }, lockedUntil: { $lte: now } },
      ],
    },
    {
      $set: { status: 'processing', lockedUntil: new Date(now.getTime() + lockMs), startedAt: now },
      $unset: { restoreTicketHash: 1, restoreTicketExpiresAt: 1 },
      $inc: { attempts: 1 },
      $push: { events: { type: 'started', at: now, actor: 'system' } },
    },
    { sort: { scheduledAt: 1 }, returnDocument: 'after' },
  )
    .select('+notifyEmail +notifyName')
    .lean() as Promise<DeletionDoc | null>;
};

const run = async (d: DeletionDoc) => {
  const done = new Set(d.steps.map((s) => s.step));
  const user = (await User.findById(d.user).select('email name').lean()) as { email: string; name: string } | null;
  const ctx: StepContext = { userId: d.user, email: d.notifyEmail ?? user?.email ?? '', now: new Date() };

  for (const step of DELETION_STEPS) {
    if (done.has(step)) continue;
    let count: number;
    try {
      count = await STEPS[step](ctx);
    } catch (err) {
      console.error(`[account-deletion] ${d._id} step ${step} failed:`, (err as Error).message);
      const code = `STEP_${step.toUpperCase()}_FAILED`;
      const at = new Date();
      await AccountDeletion.updateOne(
        { _id: d._id, status: 'processing' },
        {
          // A pause before the next automatic try: longer after every failure.
          $set: { status: 'failed', lastErrorCode: code, lockedUntil: new Date(at.getTime() + 5 * 60_000 * d.attempts) },
          $push: { events: { type: 'failed', at, actor: 'system', step, detail: code } },
        },
      );
      return;
    }
    const at = new Date();
    await AccountDeletion.updateOne(
      { _id: d._id },
      { $push: { steps: { step, doneAt: at, count }, events: { type: 'step_done', at, actor: 'system', step, detail: String(count) } } },
    );
  }

  const at = new Date();
  const finished = await AccountDeletion.updateOne(
    { _id: d._id, status: 'processing' },
    {
      $set: { status: 'completed', completedAt: at, lockedUntil: null, lastErrorCode: null },
      $unset: { open: 1, notifyEmail: 1, notifyName: 1, pausedProducts: 1 },
      $push: { events: { type: 'completed', at, actor: 'system' } },
    },
  );
  if (finished.modifiedCount) {
    await recordAudit(
      null,
      { action: 'user.deleted', category: 'user', description: d.events.some((e) => e.type === 'requested' && e.actor === 'admin') ? 'Account deleted after an admin removed it' : 'Account deleted after its closing period', actor: { id: String(d.user), name: 'Deleted user', email: '' }, resourceType: 'user', resourceId: String(d.user), metadata: { deletionId: String(d._id) } },
      { critical: true },
    );
  }
  // Last of all, to the address the account had, and not linked to the account any more.
  if (finished.modifiedCount && d.notifyEmail) {
    await queueEmail({ key: `closure:${d._id}:completed`, to: d.notifyEmail, template: 'closureCompleted', data: emailData(d, d.notifyName ?? '') });
  }
};

let running: Promise<void> | null = null;

/** Runs every deletion that is due. Calls while it runs share the run. Never throws. */
export const processDeletions = (): Promise<void> => {
  if (running) return running;
  running = (async () => {
    try {
      for (let d = await claim(new Date()); d; d = await claim(new Date())) await run(d);
    } catch (err) {
      console.error('[account-deletion] stopped:', (err as Error).message);
    } finally {
      running = null;
    }
  })();
  return running;
};

// ---------- Admin ----------

export type RemovalResult = { ok: true; completed: boolean } | { ok: false; dependencies: ClosureDependency[] };

/**
 * An admin removes the account: the same deletion as a closed account, now instead of after the grace period.
 * Its email address is free again once it has finished. Orders that aren't settled stand in the way, as they do
 * for the owner. A closure the owner asked for, or one that failed, is finished now.
 */
export const removeAccount = async (user: AccountLike, adminId: string): Promise<RemovalResult> => {
  const dependencies = await closureDependencies(user);
  if (dependencies.length) return { ok: false, dependencies };

  const now = new Date();
  const event = { type: 'requested', at: now, actor: 'admin', admin: oid(adminId) };
  const open = await AccountDeletion.findOneAndUpdate(
    { user: user._id, open: true, status: { $in: ['pending', 'failed'] } },
    { $set: { status: 'pending', scheduledAt: now, lockedUntil: null }, $push: { events: event } },
  );
  if (!open) {
    try {
      // No notifyEmail: the "closed as you asked" email is only for owners who asked.
      await AccountDeletion.create({ user: user._id, role: user.role, status: 'pending', open: true, requestedAt: now, scheduledAt: now, events: [event] });
    } catch (err) {
      // Being deleted already: the run below waits for it.
      if ((err as { code?: number }).code !== 11000) throw err;
    }
  }
  await User.updateOne({ _id: user._id, deletedAt: null }, { $set: { deletionScheduledAt: now } });
  await revokeAllSessions(user._id, 'account_closed');

  // Twice at most: a run that was just ending may have missed this one.
  await processDeletions();
  if (await AccountDeletion.exists({ user: user._id, status: 'pending' })) await processDeletions();
  return { ok: true, completed: Boolean(await User.exists({ _id: user._id, deletedAt: { $ne: null } })) };
};

const canRetry = (d: Pick<DeletionDoc, 'status'>) => d.status === 'failed';

const adminRow = (d: DeletionDoc): BeforeJson<AdminDeletionRequest> => ({
  id: String(d._id),
  userRef: String(d.user).slice(-8),
  role: d.role,
  status: d.status,
  requestedAt: d.requestedAt,
  scheduledDeletionAt: d.scheduledAt,
  completedAt: d.completedAt,
  cancelledAt: d.cancelledAt,
  attempts: d.attempts,
  lastErrorCode: d.lastErrorCode,
  canRetry: canRetry(d),
  stepsDone: d.steps.length,
  stepsTotal: DELETION_STEPS.length,
});

const adminDetail = (d: DeletionDoc): BeforeJson<AdminDeletionDetail> => {
  const done = new Map(d.steps.map((s) => [s.step, s]));
  return {
    ...adminRow(d),
    reason: d.reason,
    steps: DELETION_STEPS.map((step) => ({ step, doneAt: done.get(step)?.doneAt ?? null, count: done.get(step)?.count ?? null })),
    events: d.events.map((e) => ({
      type: e.type as AdminDeletionDetail['events'][number]['type'],
      at: e.at,
      actor: e.actor as 'user' | 'system' | 'admin',
      adminName: e.admin && typeof e.admin === 'object' && 'name' in e.admin ? e.admin.name : null,
      step: e.step ?? null,
      detail: e.detail ?? null,
    })),
  };
};

/** Matches the request id, the account id, or the end of either (as shown in the table). */
const searchFilter = (search?: string) => {
  const text = search?.trim().toLowerCase();
  if (!text) return {};
  if (/^[a-f0-9]{24}$/.test(text)) return { $or: [{ _id: oid(text) }, { user: oid(text) }] };
  if (!/^[a-f0-9]{1,23}$/.test(text)) return { _id: null };
  const re = `${escapeRegex(text)}$`;
  return {
    $expr: { $or: [{ $regexMatch: { input: { $toString: '$_id' }, regex: re } }, { $regexMatch: { input: { $toString: '$user' }, regex: re } }] },
  };
};

export const listDeletions = async ({ status = 'all', search, sortOrder = 'desc', page = 1, limit = 20 }: AdminDeletionQuery) => {
  const filter = { ...(status !== 'all' && { status }), ...searchFilter(search) };
  const [total, docs] = await Promise.all([
    AccountDeletion.countDocuments(filter),
    AccountDeletion.find(filter)
      .sort({ requestedAt: sortOrder === 'asc' ? 1 : -1, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .select('-events')
      .lean(),
  ]);
  return { requests: (docs as unknown as DeletionDoc[]).map(adminRow), total, page, pages: Math.max(1, Math.ceil(total / limit)) };
};

export const getDeletion = async (id: string) => {
  const doc = (await AccountDeletion.findById(id).populate('events.admin', 'name').lean()) as DeletionDoc | null;
  return doc && adminDetail(doc);
};

export const deletionStats = async (): Promise<AdminDeletionStats> => {
  const rows = (await AccountDeletion.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }])) as { _id: DeletionStatus; n: number }[];
  const by = Object.fromEntries(rows.map((r) => [r._id, r.n])) as Partial<Record<DeletionStatus, number>>;
  return {
    total: rows.reduce((s, r) => s + r.n, 0),
    pending: by.pending ?? 0,
    processing: by.processing ?? 0,
    completed: by.completed ?? 0,
    cancelled: by.cancelled ?? 0,
    failed: by.failed ?? 0,
    graceDays: accountPrivacyConfig().graceDays,
  };
};

export type RetryResult = { ok: true; request: BeforeJson<AdminDeletionDetail> } | { ok: false; problem: 'not_found' | 'not_retryable' };

/** An admin starts a failed deletion again, from the step that failed. Nothing deleted comes back. */
export const retryDeletion = async (id: string, adminId: string): Promise<RetryResult> => {
  const now = new Date();
  const updated = await AccountDeletion.findOneAndUpdate(
    { _id: id, status: 'failed' },
    {
      $set: { status: 'processing', lockedUntil: new Date(0), lastErrorCode: null },
      $push: { events: { type: 'retried', at: now, actor: 'admin', admin: oid(adminId) } },
    },
  );
  if (!updated) return (await AccountDeletion.exists({ _id: id })) ? { ok: false, problem: 'not_retryable' } : { ok: false, problem: 'not_found' };
  await processDeletions();
  const request = await getDeletion(id);
  return request ? { ok: true, request } : { ok: false, problem: 'not_found' };
};
