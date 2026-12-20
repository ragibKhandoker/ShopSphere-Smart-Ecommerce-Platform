import type {
  AdminQuestion,
  AdminQuestionFilter,
  ManagedQuestion,
  MyQuestion,
  PublicQuestion,
  QuestionModerationAction,
  QuestionReportReason,
  QuestionReportSummary,
  QuestionReportTarget,
  QuestionSort,
  QuestionStats,
  SellerQuestionFilter,
} from '@shopsphere/shared';
import mongoose from 'mongoose';
import Product, { LIVE } from '../models/Product.js';
import ProductQuestion, { REVISIONS_KEPT } from '../models/ProductQuestion.ts';
import QuestionReport from '../models/QuestionReport.ts';
import User from '../models/User.js';
import type { BeforeJson } from '../utils/apiResponse.ts';
import { skipFor } from '../validators/commonValidator.ts';
import { answerNotice, questionNotice } from '../views/notifications/index.ts';
import { tell } from './noticeDelivery.ts';
import { notifyMany } from './notifications.ts';
import { escapeRegex } from './productListing.ts';
import { publicName } from './reviews.ts';

// Product Q&A (docs/PRODUCT_QA.md). Customers ask about a product; its seller answers in public, or the
// ShopSphere team (admins) for ShopSphere's own products (seller: null). Who does what always comes from the
// access token; ownership is checked here, against the question's `seller`.

type Id = mongoose.Types.ObjectId;
const oid = (id: string | Id) => new mongoose.Types.ObjectId(String(id));

/** A customer may have this many unanswered questions about one product at a time. */
const pendingPerProduct = () => {
  const n = Number(process.env.QUESTION_PENDING_PER_PRODUCT);
  return Number.isInteger(n) && n > 0 ? n : 5;
};

const RECENT_DAYS = 7;
/** What a question shows of the customer who asked it. */
const ASKER = 'name deletedAt';
const recentSince = () => new Date(Date.now() - RECENT_DAYS * 24 * 60 * 60_000);

interface QDoc {
  _id: Id;
  product: Id;
  seller: Id | null;
  customer: Id | { _id: Id; name?: string; deletedAt?: Date | null } | null;
  productTitle: string;
  productImage: string;
  question: string;
  status: 'pending' | 'answered';
  answer: string;
  answeredBy: Id | null;
  answeredAt: Date | null;
  answerUpdatedAt: Date | null;
  isEdited: boolean;
  answerRevisions: { answer: string; by?: Id; at: Date }[];
  helpfulCount: number;
  hidden: boolean;
  answerHidden: boolean;
  openReports: number;
  moderation: { action: QuestionModerationAction; by: Id; note: string; at: Date }[];
  createdAt: Date;
  updatedAt: Date;
}

interface Shop {
  _id: Id;
  isActive?: boolean;
  deletedAt?: Date | null;
  seller?: { shopName?: string; status?: string };
}

/** "Rahim K."; a deleted account is "ShopSphere customer". */
const askerName = (customer: QDoc['customer']) =>
  customer && typeof customer === 'object' && 'name' in customer && !(customer as { deletedAt?: Date | null }).deletedAt
    ? publicName(customer.name)
    : 'ShopSphere customer';

/** The answering shops of these questions, by id. */
const shopsOf = async (docs: QDoc[]) => {
  const ids = [...new Set(docs.flatMap((d) => (d.seller ? [String(d.seller)] : [])))];
  const shops = ids.length ? ((await User.find({ _id: { $in: ids } }).select('isActive deletedAt seller.shopName seller.status').lean()) as unknown as Shop[]) : [];
  return new Map(shops.map((s) => [String(s._id), s]));
};

/** Visible (not moderated away) answer, or null. A hidden answer shows the question as waiting again. */
const visibleAnswer = (d: QDoc, shops: Map<string, Shop>): BeforeJson<PublicQuestion['answer']> => {
  if (d.status !== 'answered' || d.answerHidden || !d.answer || !d.answeredAt) return null;
  const shop = d.seller ? shops.get(String(d.seller)) : undefined;
  const official = !d.seller;
  return {
    text: d.answer,
    by: official ? 'ShopSphere' : shop?.seller?.shopName || 'Seller',
    verified: official || (shop?.seller?.status === 'approved' && shop.isActive !== false && !shop.deletedAt),
    official,
    answeredAt: d.answeredAt,
    edited: d.isEdited,
    updatedAt: d.isEdited ? d.answerUpdatedAt : null,
  };
};

const publicQuestion = (d: QDoc, shops: Map<string, Shop>, viewer: string | null, voted: Set<string>): BeforeJson<PublicQuestion> => {
  const answer = visibleAnswer(d, shops);
  const customerId = d.customer && typeof d.customer === 'object' && '_id' in d.customer ? d.customer._id : d.customer;
  return {
    id: String(d._id),
    question: d.question,
    askedBy: askerName(d.customer),
    createdAt: d.createdAt,
    status: answer ? 'answered' : 'pending',
    answer,
    helpful: d.helpfulCount,
    votedByMe: voted.has(String(d._id)),
    mine: Boolean(viewer && customerId && String(customerId) === viewer),
  };
};

/** Which of these questions the viewer found helpful. The votes themselves never leave the server. */
const votesOf = async (viewer: string | null, ids: Id[]) => {
  if (!viewer || !ids.length) return new Set<string>();
  const rows = await ProductQuestion.find({ _id: { $in: ids }, helpfulVotes: oid(viewer) }).select('_id').lean();
  return new Set(rows.map((r) => String(r._id)));
};

const pages = (total: number, limit: number) => Math.max(1, Math.ceil(total / limit));

const textMatch = (search: string, fields: string[]) => {
  if (!search) return {};
  const re = new RegExp(escapeRegex(search), 'i');
  return { $or: fields.map((f) => ({ [f]: re })) };
};

// ---------- Customers ----------

/** A product that can be asked about: on sale and not deleted. */
const liveProduct = (productId: string) =>
  Product.findOne({ _id: productId, ...LIVE }).select('title image images seller').lean() as Promise<{
    _id: Id;
    title: string;
    image?: string;
    images?: { secure_url?: string; isPrimary?: boolean }[];
    seller?: Id | null;
  } | null>;

/** Signs of spam that no real question has: many links, or one character typed on and on. */
export const looksLikeSpam = (text: string) => (text.match(/https?:\/\/|www\./gi)?.length ?? 0) > 2 || /(.)\1{19,}/u.test(text);

const sameText = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim();

type AskResult =
  | { question: BeforeJson<PublicQuestion> }
  | { problem: 'product_unavailable' | 'own_product' | 'too_many_pending' | 'duplicate' | 'spam' };

/** `userId` is a customer's, from the access token. */
export const askQuestion = async (userId: string, productId: string, text: string): Promise<AskResult> => {
  const product = await liveProduct(productId);
  if (!product) return { problem: 'product_unavailable' };
  if (product.seller && String(product.seller) === userId) return { problem: 'own_product' };
  if (looksLikeSpam(text)) return { problem: 'spam' };

  const customer = oid(userId);
  const mine = await ProductQuestion.find({ product: product._id, customer }).select('question status').lean();
  if (mine.some((q) => sameText(q.question) === sameText(text))) return { problem: 'duplicate' };
  if (mine.filter((q) => q.status === 'pending').length >= pendingPerProduct()) return { problem: 'too_many_pending' };

  const image = product.images?.find((i) => i.isPrimary)?.secure_url ?? product.images?.[0]?.secure_url ?? product.image ?? '';
  const doc = await ProductQuestion.create({
    product: product._id,
    seller: product.seller ?? null,
    customer,
    productTitle: product.title,
    productImage: image,
    question: text,
  });

  const notice = { title: product.title, question: text };
  const key = `question:${doc._id}`;
  if (product.seller) {
    await tell(product.seller, key, questionNotice({ ...notice, link: `/seller/questions?question=${doc._id}` }));
  } else {
    const admins = (await User.find({ role: 'admin', isActive: { $ne: false } }).select('_id').lean()).map((u) => u._id);
    await notifyMany(admins, key, { ...questionNotice({ ...notice, link: `/admin/questions?status=all&question=${doc._id}` }), preference: null });
  }

  const asker = await User.findById(customer).select(ASKER).lean();
  const lean = { ...doc.toObject(), customer: asker } as unknown as QDoc;
  return { question: publicQuestion(lean, new Map(), userId, new Set()) };
};

const SORTS: Record<QuestionSort, Record<string, 1 | -1>> = {
  newest: { createdAt: -1, _id: -1 },
  oldest: { createdAt: 1, _id: 1 },
  // 'answered' comes before 'pending'.
  answered: { status: 1, createdAt: -1, _id: -1 },
  unanswered: { status: -1, createdAt: -1, _id: -1 },
};

/** The product page. Null when the product isn't on sale. */
export const productQuestions = async (
  productId: string,
  viewer: string | null,
  { sort, search, page, limit }: { sort: QuestionSort; search: string; page: number; limit: number },
) => {
  const product = await Product.findOne({ _id: productId, ...LIVE }).select('_id').lean();
  if (!product) return null;
  const base = { product: product._id, hidden: false };
  const filter = { ...base, ...textMatch(search, ['question', 'answer']) };
  const [docs, total, byStatus] = await Promise.all([
    ProductQuestion.find(filter).sort(SORTS[sort]).skip(skipFor({ page, limit })).limit(limit).populate('customer', ASKER).lean(),
    ProductQuestion.countDocuments(filter),
    ProductQuestion.aggregate<{ _id: string; n: number }>([{ $match: base }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
  ]);
  const list = docs as unknown as QDoc[];
  const [shops, voted] = await Promise.all([shopsOf(list), votesOf(viewer, list.map((d) => d._id))]);
  const answered = byStatus.find((r) => r._id === 'answered')?.n ?? 0;
  const pending = byStatus.find((r) => r._id === 'pending')?.n ?? 0;
  return {
    questions: list.map((d) => publicQuestion(d, shops, viewer, voted)),
    total,
    page,
    pages: pages(total, limit),
    counts: { all: answered + pending, answered, pending },
  };
};

/** Turns the viewer's "helpful" vote on or off. Null: no such question, or a hidden one. One vote per account. */
export const toggleHelpful = async (userId: string, questionId: string) => {
  const user = oid(userId);
  const added = await ProductQuestion.findOneAndUpdate(
    { _id: questionId, hidden: false, helpfulVotes: { $ne: user } },
    { $push: { helpfulVotes: user }, $inc: { helpfulCount: 1 } },
    { returnDocument: 'after', timestamps: false },
  )
    .select('helpfulCount')
    .lean();
  if (added) return { helpful: added.helpfulCount, votedByMe: true };
  const removed = await ProductQuestion.findOneAndUpdate(
    { _id: questionId, hidden: false, helpfulVotes: user },
    { $pull: { helpfulVotes: user }, $inc: { helpfulCount: -1 } },
    { returnDocument: 'after', timestamps: false },
  )
    .select('helpfulCount')
    .lean();
  if (removed) return { helpful: Math.max(0, removed.helpfulCount), votedByMe: false };
  return null;
};

type ReportResult = { ok: true } | { problem: 'not_found' | 'no_answer' | 'own_content' | 'duplicate' };

export const reportQuestion = async (
  userId: string,
  questionId: string,
  { target, reason, note = '' }: { target: QuestionReportTarget; reason: QuestionReportReason; note?: string },
): Promise<ReportResult> => {
  const q = (await ProductQuestion.findOne({ _id: questionId, hidden: false }).lean()) as unknown as QDoc | null;
  if (!q) return { problem: 'not_found' };
  if (target === 'answer' && (q.status !== 'answered' || q.answerHidden || !q.answer)) return { problem: 'no_answer' };
  const own = target === 'question' ? String(q.customer) === userId : String(q.answeredBy) === userId || (q.seller && String(q.seller) === userId);
  if (own) return { problem: 'own_content' };
  try {
    await QuestionReport.create({ question: q._id, target, reporter: oid(userId), reason, note });
  } catch (err) {
    if ((err as { code?: number })?.code === 11000) return { problem: 'duplicate' };
    throw err;
  }
  await ProductQuestion.updateOne({ _id: q._id }, { $inc: { openReports: 1 } });
  return { ok: true };
};

/** The customer's own questions, hidden ones too (marked), newest first. */
export const myQuestions = async (userId: string, { page, limit }: { page: number; limit: number }) => {
  const filter = { customer: oid(userId) };
  const [docs, total] = await Promise.all([
    ProductQuestion.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skipFor({ page, limit })).limit(limit).populate('customer', ASKER).lean(),
    ProductQuestion.countDocuments(filter),
  ]);
  const list = docs as unknown as QDoc[];
  const [shops, voted, live] = await Promise.all([
    shopsOf(list),
    votesOf(userId, list.map((d) => d._id)),
    Product.find({ ...LIVE, _id: { $in: list.map((d) => d.product) } }).select('_id').lean(),
  ]);
  const onSale = new Set(live.map((p) => String(p._id)));
  const questions = list.map(
    (d): BeforeJson<MyQuestion> => ({
      ...publicQuestion(d, shops, userId, voted),
      product: { id: onSale.has(String(d.product)) ? String(d.product) : null, title: d.productTitle, image: d.productImage },
      hidden: d.hidden,
    }),
  );
  return { questions, total, page, pages: pages(total, limit) };
};

// ---------- Sellers, and admins for ShopSphere's own products ----------

/** Whose questions: a seller's, or ShopSphere's own (null). */
export type Answerer = Id | null;

const managed = (d: QDoc): BeforeJson<ManagedQuestion> => ({
  id: String(d._id),
  question: d.question,
  status: d.status,
  createdAt: d.createdAt,
  customer: { name: askerName(d.customer) },
  product: { id: String(d.product), title: d.productTitle, image: d.productImage },
  answer:
    d.answer && d.answeredAt
      ? { text: d.answer, answeredAt: d.answeredAt, edited: d.isEdited, updatedAt: d.isEdited ? d.answerUpdatedAt : null }
      : null,
  helpful: d.helpfulCount,
  hidden: d.hidden,
  answerHidden: d.answerHidden,
});

const STATUS_FILTER: Record<SellerQuestionFilter, () => object> = {
  all: () => ({}),
  unanswered: () => ({ status: 'pending' }),
  answered: () => ({ status: 'answered' }),
  recent: () => ({ createdAt: { $gte: recentSince() } }),
};

export const questionStats = async (seller: Answerer): Promise<QuestionStats> => {
  const [row] = await ProductQuestion.aggregate<QuestionStats>([
    { $match: { seller, hidden: false } },
    {
      $group: {
        _id: null,
        total: { $sum: 1 },
        unanswered: { $sum: { $cond: [{ $eq: ['$status', 'pending'] }, 1, 0] } },
        answered: { $sum: { $cond: [{ $eq: ['$status', 'answered'] }, 1, 0] } },
        recent: { $sum: { $cond: [{ $gte: ['$createdAt', recentSince()] }, 1, 0] } },
      },
    },
    { $project: { _id: 0, total: 1, unanswered: 1, answered: 1, recent: 1 } },
  ]);
  return row ?? { total: 0, unanswered: 0, answered: 0, recent: 0 };
};

/** Seller Center's list. Questions a moderator hid are not shown to the seller. */
export const sellerQuestions = async (
  seller: Answerer,
  {
    status,
    product,
    question,
    search,
    sort,
    page,
    limit,
  }: { status: SellerQuestionFilter; product?: string; question?: string; search: string; sort: 'newest' | 'oldest'; page: number; limit: number },
) => {
  const base = { seller, hidden: false };
  const filter = {
    ...base,
    ...(question && { _id: oid(question) }),
    ...STATUS_FILTER[status](),
    ...(product && { product: oid(product) }),
    ...textMatch(search, ['question', 'answer', 'productTitle']),
  };
  const [docs, total, stats, products] = await Promise.all([
    ProductQuestion.find(filter).sort(SORTS[sort]).skip(skipFor({ page, limit })).limit(limit).populate('customer', ASKER).lean(),
    ProductQuestion.countDocuments(filter),
    questionStats(seller),
    ProductQuestion.aggregate<{ _id: Id; title: string }>([
      { $match: base },
      { $sort: { createdAt: -1 } },
      { $group: { _id: '$product', title: { $first: '$productTitle' } } },
      { $sort: { title: 1 } },
      { $limit: 200 },
    ]),
  ]);
  return {
    questions: (docs as unknown as QDoc[]).map(managed),
    total,
    page,
    pages: pages(total, limit),
    stats,
    products: products.map((p) => ({ id: String(p._id), title: p.title })),
  };
};

type AnswerResult =
  | { question: BeforeJson<ManagedQuestion>; changed: boolean }
  | { problem: 'not_found' | 'forbidden' | 'already_answered' | 'not_answered' | 'conflict' };

/**
 * Answers a question (`edit` false) or changes the answer (`edit` true). Only the question's own seller, or
 * an admin for ShopSphere's own products (seller null). The first answer tells the customer, once.
 */
export const answerQuestion = async (seller: Answerer, actorId: string, questionId: string, text: string, edit: boolean): Promise<AnswerResult> => {
  const q = (await ProductQuestion.findById(questionId).lean()) as unknown as QDoc | null;
  if (!q || q.hidden) return { problem: 'not_found' };
  const owner = seller === null ? q.seller === null : Boolean(q.seller && q.seller.equals(seller));
  if (!owner) return { problem: 'forbidden' };
  const actor = oid(actorId);
  const now = new Date();

  if (!edit) {
    if (q.status === 'answered') return { problem: 'already_answered' };
    // A moderator may have hidden an earlier answer: the old one is kept with the revisions.
    const revisions = q.answer ? [{ answer: q.answer, by: q.answeredBy ?? undefined, at: q.answerUpdatedAt ?? q.answeredAt ?? now }] : [];
    const doc = await ProductQuestion.findOneAndUpdate(
      { _id: q._id, status: 'pending', hidden: false },
      {
        $set: { status: 'answered', answer: text, answeredBy: actor, answeredAt: now, answerUpdatedAt: null, isEdited: false, answerHidden: false },
        ...(revisions.length && { $push: { answerRevisions: { $each: revisions, $slice: -REVISIONS_KEPT } } }),
      },
      { returnDocument: 'after' },
    )
      .populate('customer', ASKER)
      .lean();
    if (!doc) return { problem: 'conflict' };
    const answered = doc as unknown as QDoc;
    const by = seller === null ? 'ShopSphere' : (((await User.findById(seller).select('seller.shopName').lean()) as unknown as Shop | null)?.seller?.shopName ?? 'The seller');
    const customerId = answered.customer && typeof answered.customer === 'object' && '_id' in answered.customer ? answered.customer._id : q.customer;
    if (customerId) {
      await tell(customerId, `answer:${q._id}`, answerNotice({ productId: String(q.product), title: q.productTitle, by, answer: text }));
    }
    return { question: managed(answered), changed: true };
  }

  if (q.status !== 'answered' || !q.answer) return { problem: 'not_answered' };
  if (q.answer === text) return { question: managed((await ProductQuestion.findById(q._id).populate('customer', ASKER).lean()) as unknown as QDoc), changed: false };
  const doc = await ProductQuestion.findOneAndUpdate(
    // Unchanged since it was read: two edits at once don't lose one silently.
    { _id: q._id, status: 'answered', answer: q.answer, hidden: false },
    {
      $set: { answer: text, answeredBy: actor, answerUpdatedAt: now, isEdited: true },
      $push: { answerRevisions: { $each: [{ answer: q.answer, by: q.answeredBy ?? undefined, at: q.answerUpdatedAt ?? q.answeredAt ?? now }], $slice: -REVISIONS_KEPT } },
    },
    { returnDocument: 'after' },
  )
    .populate('customer', ASKER)
    .lean();
  if (!doc) return { problem: 'conflict' };
  return { question: managed(doc as unknown as QDoc), changed: true };
};

// ---------- Admin ----------

const ADMIN_FILTER: Record<AdminQuestionFilter, object> = {
  reported: { openReports: { $gt: 0 } },
  all: {},
  hidden: { $or: [{ hidden: true }, { answerHidden: true }] },
  unanswered: { status: 'pending', hidden: false },
};

const adminQuestions_ = async (docs: QDoc[]) => {
  const ids = docs.map((d) => d._id);
  const [shops, reports] = await Promise.all([
    shopsOf(docs),
    QuestionReport.find({ question: { $in: ids }, status: 'open' }).sort({ createdAt: -1 }).select('question target reason note createdAt').lean(),
  ]);
  const byQuestion = new Map<string, BeforeJson<QuestionReportSummary>[]>();
  for (const r of reports) {
    const list = byQuestion.get(String(r.question)) ?? [];
    list.push({ target: r.target, reason: r.reason, note: r.note ?? '', createdAt: r.createdAt });
    byQuestion.set(String(r.question), list);
  }
  return docs.map(
    (d): BeforeJson<AdminQuestion> => ({
      ...managed(d),
      shop: d.seller ? shops.get(String(d.seller))?.seller?.shopName ?? 'Closed shop' : null,
      reports: (byQuestion.get(String(d._id)) ?? []).slice(0, 20),
      moderation: d.moderation.map((m) => ({ action: m.action, note: m.note, at: m.at })),
    }),
  );
};

export const adminQuestions = async ({ status, search, question, page, limit }: { status: AdminQuestionFilter; search: string; question?: string; page: number; limit: number }) => {
  const filter = { ...ADMIN_FILTER[status], ...(question && { _id: oid(question) }), ...textMatch(search, ['question', 'answer', 'productTitle']) };
  const sort: Record<string, 1 | -1> = status === 'reported' ? { openReports: -1, updatedAt: -1, _id: -1 } : { createdAt: -1, _id: -1 };
  const [docs, total, ...counts] = await Promise.all([
    ProductQuestion.find(filter).sort(sort).skip(skipFor({ page, limit })).limit(limit).populate('customer', ASKER).lean(),
    ProductQuestion.countDocuments(filter),
    ...(Object.keys(ADMIN_FILTER) as AdminQuestionFilter[]).map((k) => ProductQuestion.countDocuments(ADMIN_FILTER[k])),
  ]);
  const keys = Object.keys(ADMIN_FILTER) as AdminQuestionFilter[];
  return {
    questions: await adminQuestions_(docs as unknown as QDoc[]),
    total,
    page,
    pages: pages(total, limit),
    counts: Object.fromEntries(keys.map((k, i) => [k, counts[i]])) as Record<AdminQuestionFilter, number>,
  };
};

type ModerateResult = { question: BeforeJson<AdminQuestion>; before: { hidden: boolean; answerHidden: boolean } } | { problem: 'not_found' | 'no_answer' };

/**
 * Hides or brings back a question or its answer, or dismisses its reports. Nothing is deleted: every action
 * is kept in `moderation`, and the reports are marked resolved or dismissed.
 */
export const moderateQuestion = async (adminId: string, questionId: string, action: QuestionModerationAction, note = ''): Promise<ModerateResult> => {
  const q = (await ProductQuestion.findById(questionId).lean()) as unknown as QDoc | null;
  if (!q) return { problem: 'not_found' };
  if ((action === 'hide_answer' || action === 'restore_answer') && !q.answer) return { problem: 'no_answer' };

  const admin = oid(adminId);
  const now = new Date();
  const set: Record<string, unknown> = {};
  let reports: { filter: object; status: 'resolved' | 'dismissed' } | null = null;
  switch (action) {
    case 'hide_question':
      set.hidden = true;
      reports = { filter: {}, status: 'resolved' };
      break;
    case 'restore_question':
      set.hidden = false;
      break;
    case 'hide_answer':
      // The question waits for an answer again: the seller may write a better one.
      Object.assign(set, { answerHidden: true, status: 'pending' });
      reports = { filter: { target: 'answer' }, status: 'resolved' };
      break;
    case 'restore_answer':
      Object.assign(set, { answerHidden: false, status: 'answered' });
      break;
    case 'dismiss_reports':
      reports = { filter: {}, status: 'dismissed' };
      break;
  }
  if (reports) {
    await QuestionReport.updateMany({ question: q._id, status: 'open', ...reports.filter }, { $set: { status: reports.status, handledBy: admin, handledAt: now } });
  }
  const open = await QuestionReport.countDocuments({ question: q._id, status: 'open' });
  const doc = await ProductQuestion.findByIdAndUpdate(
    q._id,
    { $set: { ...set, openReports: open }, $push: { moderation: { action, by: admin, note, at: now } } },
    { returnDocument: 'after' },
  )
    .populate('customer', ASKER)
    .lean();
  if (!doc) return { problem: 'not_found' };
  const [question] = await adminQuestions_([doc as unknown as QDoc]);
  return { question, before: { hidden: q.hidden, answerHidden: q.answerHidden } };
};

// ---------- Accounts that are closed ----------

/**
 * When an account is deleted: its unanswered questions go (with their reports), its helpful votes are taken
 * away, and its answered questions stay for other shoppers, shown as from "ShopSphere customer".
 * Reports it made stay, for the moderation record. Can run again.
 */
export const forgetQuestionsOf = async (userId: Id | string) => {
  const user = oid(userId);
  const unanswered = await ProductQuestion.find({ customer: user, status: 'pending' }).select('_id').lean();
  const ids = unanswered.map((q) => q._id);
  const [, removed, voted] = await Promise.all([
    QuestionReport.deleteMany({ question: { $in: ids } }),
    ProductQuestion.deleteMany({ _id: { $in: ids } }),
    ProductQuestion.updateMany({ helpfulVotes: user }, { $pull: { helpfulVotes: user }, $inc: { helpfulCount: -1 } }, { timestamps: false }),
  ]);
  return (removed.deletedCount ?? 0) + (voted.modifiedCount ?? 0);
};
