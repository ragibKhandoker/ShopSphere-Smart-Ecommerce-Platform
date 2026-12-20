import type { CustomerGuideTask, GuideProgress, GuideTask, GuideType, SellerGuideTask, UpdateGuideProgressRequest } from '@shopsphere/shared';
import mongoose from 'mongoose';
import { GUIDES } from '../config/guideConfig.ts';
import Cart from '../models/Cart.ts';
import Order from '../models/Order.ts';
import Product from '../models/Product.js';
import Review from '../models/Review.ts';
import User from '../models/User.js';
import UserGuideProgress, { type GuideProgressDoc } from '../models/UserGuideProgress.ts';
import Wishlist from '../models/Wishlist.ts';
import type { BeforeJson } from '../utils/apiResponse.ts';

// The progress of a signed-in account in the "How It Works" guides (docs/HOW_IT_WORKS.md).

// ---------- What the account's own data shows ----------

/** Only facts. Looking at products, following an order or reading statistics leaves nothing to check. */
const customerFacts = async (user: string): Promise<Partial<Record<CustomerGuideTask, unknown>>> => {
  const [saved, inCart, ordered, paid, reviewed] = await Promise.all([
    Wishlist.exists({ userId: user, 'items.0': { $exists: true } }),
    Cart.exists({ userId: user, 'items.0': { $exists: true } }),
    Order.exists({ user }),
    Order.exists({ user, paymentStatus: 'paid' }),
    Review.exists({ user }),
  ]);
  // An order came out of a cart, which is empty by now.
  return { 'create-account': true, 'save-to-wishlist': saved, 'add-to-cart': inCart ?? ordered, 'place-order': ordered, 'complete-payment': paid, 'write-review': reviewed };
};

const PROCESSED = ['confirmed', 'processing', 'packed', 'shipped', 'out_for_delivery', 'delivery_failed', 'delivered'];

interface Shop {
  role: string;
  seller?: { logo?: object; description?: string; contactEmail?: string; contactPhone?: string };
}
const sellerFacts = async (user: string): Promise<Partial<Record<SellerGuideTask, unknown>>> => {
  const account = (await User.findById(user).select('role seller').lean()) as unknown as Shop | null;
  if (account?.role !== 'seller') return {};
  const { logo, description, contactEmail, contactPhone } = account.seller ?? {};
  const [listed, stocked, received, processed, delivered] = await Promise.all([
    Product.exists({ seller: user }),
    Product.exists({ seller: user, stock: { $gt: 0 } }),
    Order.exists({ 'fulfillments.seller': user }),
    Order.exists({ fulfillments: { $elemMatch: { seller: user, status: { $in: PROCESSED } } } }),
    Order.exists({ fulfillments: { $elemMatch: { seller: user, status: 'delivered' } } }),
  ]);
  return {
    'create-seller-account': true,
    'complete-profile': logo && description && (contactEmail || contactPhone),
    'add-product': listed,
    'set-stock': stocked,
    'first-order': received,
    'process-order': processed,
    'complete-delivery': delivered,
  };
};

const confirmedTasks = async (userId: string, guideType: GuideType): Promise<GuideTask[]> => {
  const facts: Partial<Record<GuideTask, unknown>> = await (guideType === 'customer' ? customerFacts(userId) : sellerFacts(userId));
  return GUIDES[guideType].tasks.filter((t) => facts[t]);
};

// ---------- Reading and saving ----------

const view = async (userId: string, guideType: GuideType, doc: GuideProgressDoc | null): Promise<BeforeJson<GuideProgress>> => {
  const { steps, tasks } = GUIDES[guideType];
  return {
    guideType,
    currentStep: Math.min(doc?.currentStep ?? 1, steps.length),
    completedSteps: steps.filter((s) => doc?.completedSteps.includes(s)),
    completionPercentage: doc?.completionPercentage ?? 0,
    isCompleted: doc?.isCompleted ?? false,
    completedAt: doc?.completedAt ?? null,
    tickedTasks: tasks.filter((t) => doc?.tickedTasks.includes(t)),
    confirmedTasks: await confirmedTasks(userId, guideType),
    updatedAt: doc?.updatedAt ?? null,
  };
};

export const readGuideProgress = async (userId: string, guideType: GuideType) =>
  view(userId, guideType, (await UserGuideProgress.findOne({ userId, guideType }).lean()) as unknown as GuideProgressDoc | null);

/**
 * Saves the changes in one step in the database, so two tabs never undo each other's. The percentage is worked
 * out there as well, from the steps as they are then.
 */
export const updateGuideProgress = async (userId: string, guideType: GuideType, { currentStep, completedSteps = [], tasks = {} }: UpdateGuideProgressRequest) => {
  const { steps } = GUIDES[guideType];
  const ticked = (Object.keys(tasks) as GuideTask[]).filter((t) => tasks[t]);
  const unticked = (Object.keys(tasks) as GuideTask[]).filter((t) => !tasks[t]);
  const list = (path: string) => ({ $ifNull: [path, []] });

  const save = () =>
    UserGuideProgress.findOneAndUpdate(
      { userId: new mongoose.Types.ObjectId(userId), guideType },
      [
        {
          $set: {
            // Sets: no step or task is ever in there twice.
            completedSteps: { $setIntersection: [{ $setUnion: [list('$completedSteps'), completedSteps] }, [...steps]] },
            tickedTasks: { $setDifference: [{ $setUnion: [list('$tickedTasks'), ticked] }, unticked] },
            currentStep: currentStep ?? { $ifNull: ['$currentStep', 1] },
            createdAt: { $ifNull: ['$createdAt', '$$NOW'] },
            updatedAt: '$$NOW',
          },
        },
        {
          $set: {
            completionPercentage: { $round: [{ $multiply: [{ $divide: [{ $size: '$completedSteps' }, steps.length] }, 100] }, 0] },
            isCompleted: { $eq: [{ $size: '$completedSteps' }, steps.length] },
          },
        },
        { $set: { completedAt: { $cond: ['$isCompleted', { $ifNull: ['$completedAt', '$$NOW'] }, null] } } },
      ],
      { upsert: true, returnDocument: 'after', updatePipeline: true, timestamps: false },
    ).lean() as unknown as Promise<GuideProgressDoc>;

  let doc: GuideProgressDoc;
  try {
    doc = await save();
  } catch (err) {
    // Another request made the document a moment ago: now it is there.
    if ((err as { code?: number }).code !== 11000) throw err;
    doc = await save();
  }
  return view(userId, guideType, doc);
};

/** Starts over: steps and ticks. What the account's data shows stays true, of course. */
export const resetGuideProgress = async (userId: string, guideType: GuideType) => {
  await UserGuideProgress.deleteOne({ userId, guideType });
  return view(userId, guideType, null);
};
