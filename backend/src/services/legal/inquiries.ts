import type { ContactRequest, InquiryDetails, InquiryQuery, InquiryStatus, InquirySummary } from '@shopsphere/shared';
import crypto from 'node:crypto';
import type mongoose from 'mongoose';
import ContactInquiry, { INQUIRY_CATEGORY_LABELS, INQUIRY_NOTES_MAX, INQUIRY_STATUSES } from '../../models/ContactInquiry.ts';
import type { BeforeJson } from '../../utils/apiResponse.ts';
import { skipFor } from '../../validators/commonValidator.ts';
import { contactInquiryNotice } from '../../views/notifications/index.ts';
import { queueEmail } from '../emailService.ts';
import { tell } from '../noticeDelivery.ts';
import { admins } from '../orderNotifications.ts';
import { escapeRegex } from '../productListing.ts';

// The contact form's messages (docs/LEGAL_PAGES.md): saving them once, telling the admins, and the admins' handling.

type Id = mongoose.Types.ObjectId;
type By = { _id: Id; name?: string } | null | undefined;
interface InquiryDoc {
  _id: Id;
  reference: string;
  name: string;
  email: string;
  subject: string;
  category: InquirySummary['category'];
  message: string;
  status: InquiryStatus;
  user?: { _id: Id; name?: string; role?: string } | null;
  resolvedAt?: Date | null;
  notes?: { _id: Id; text: string; author?: By; at: Date }[];
  history?: { status: InquiryStatus; by?: By; at: Date }[];
  createdAt: Date;
  updatedAt: Date;
}

/** The same message again within this time is the same inquiry. */
const DUPLICATE_MS = 10 * 60_000;
/** Confirmation emails to one address per hour: the form can't be used to flood somebody's inbox. */
const CONFIRMATIONS_PER_HOUR = 3;

// Without 0/O, 1/I/L: easy to read out on the phone.
const LETTERS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
/** The day in Bangladesh, as people see it on the site. */
const day = (at: Date) => at.toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' }).slice(2).replaceAll('-', '');
export const newReference = (now = new Date()) =>
  `CT-${day(now)}-${Array.from({ length: 5 }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join('')}`;

const isDuplicate = (err: unknown): err is { keyPattern?: Record<string, unknown> } => (err as { code?: number }).code === 11000;

/** Saves the message and tells the admins. A message sent twice (double click, reload) gives the first one's reference. */
export const submitInquiry = async ({ name, email, subject, category, message }: ContactRequest, user: { id: string } | null) => {
  const now = new Date();
  const contentHash = crypto.createHash('sha256').update(JSON.stringify([email, subject.toLowerCase(), message.toLowerCase()])).digest('hex');
  const earlier = await ContactInquiry.findOne({ contentHash, createdAt: { $gt: new Date(now.getTime() - DUPLICATE_MS) } })
    .select('reference')
    .lean();
  if (earlier) return { reference: earlier.reference, duplicate: true };

  const requestKey = `${contentHash}:${Math.floor(now.getTime() / DUPLICATE_MS)}`;
  for (let attempt = 0; ; attempt++) {
    try {
      const doc = await ContactInquiry.create({ reference: newReference(now), name, email, subject, category, message, user: user?.id ?? null, contentHash, requestKey, history: [{ status: 'new', at: now }] });
      void announce({ id: String(doc._id), reference: doc.reference, email, subject, category, user: user?.id });
      return { reference: doc.reference, duplicate: false };
    } catch (err) {
      if (!isDuplicate(err)) throw err;
      // The same message at the same moment: the other request saved it.
      const twin = await ContactInquiry.findOne({ requestKey }).select('reference').lean();
      if (twin) return { reference: twin.reference, duplicate: true };
      // Two messages drew the same reference.
      if (attempt >= 4) throw err;
    }
  }
};

/** Never throws: the message is saved already. */
const announce = async (i: { id: string; reference: string; email: string; subject: string; category: keyof typeof INQUIRY_CATEGORY_LABELS; user?: string }) => {
  try {
    const category = INQUIRY_CATEGORY_LABELS[i.category];
    const notice = contactInquiryNotice({ id: i.id, reference: i.reference, category, subject: i.subject });
    await Promise.all((await admins()).map((admin) => tell(admin, `contact_inquiry:${i.id}`, notice)));
    const recent = await ContactInquiry.countDocuments({ email: i.email, createdAt: { $gt: new Date(Date.now() - 60 * 60_000) } });
    // Nothing they typed goes into it: anyone can enter anyone's address.
    if (recent <= CONFIRMATIONS_PER_HOUR) await queueEmail({ key: `contact:${i.id}`, to: i.email, template: 'contactReceived', data: { reference: i.reference, category }, ...(i.user && { user: i.user }) });
  } catch (err) {
    console.error(`[contact] ${i.reference} not announced:`, (err as Error).message);
  }
};

// ---------- Admin ----------

const person = (by: By) => (by ? { id: String(by._id), name: by.name ?? '' } : null);

const summaryJson = (i: InquiryDoc): BeforeJson<InquirySummary> => ({
  id: String(i._id),
  reference: i.reference,
  name: i.name,
  email: i.email,
  subject: i.subject,
  category: i.category,
  status: i.status,
  user: i.user ? { id: String(i.user._id), name: i.user.name ?? '', role: i.user.role ?? '' } : null,
  createdAt: i.createdAt,
  updatedAt: i.updatedAt,
});

const OPEN: InquiryStatus[] = ['new', 'in_progress', 'waiting_for_response'];

export const listInquiries = async ({ status = 'all', category = 'all', search = '', page = 1, limit = 20 }: InquiryQuery) => {
  const text = search && new RegExp(escapeRegex(search), 'i');
  const others = {
    ...(category !== 'all' && { category }),
    ...(text && { $or: [{ reference: text }, { name: text }, { email: text }, { subject: text }] }),
  };
  const filter = { ...others, ...(status !== 'all' && { status: status === 'open' ? { $in: OPEN } : status }) };
  const [docs, total, byStatus] = await Promise.all([
    ContactInquiry.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skipFor({ page, limit })).limit(limit).select('-message -notes -history').populate('user', 'name role').lean() as unknown as Promise<InquiryDoc[]>,
    ContactInquiry.countDocuments(filter),
    ContactInquiry.aggregate<{ _id: InquiryStatus; n: number }>([{ $match: others }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
  ]);
  const counts = Object.fromEntries(INQUIRY_STATUSES.map((s) => [s, byStatus.find((b) => b._id === s)?.n ?? 0])) as Record<InquiryStatus, number>;
  return { inquiries: docs.map(summaryJson), total, page, pages: Math.max(1, Math.ceil(total / limit)), counts };
};

export const inquiryDetails = async (id: string): Promise<BeforeJson<InquiryDetails> | null> => {
  const i = (await ContactInquiry.findById(id).populate('user', 'name role').populate('notes.author', 'name').populate('history.by', 'name').lean()) as unknown as InquiryDoc | null;
  return (
    i && {
      ...summaryJson(i),
      message: i.message,
      resolvedAt: i.resolvedAt ?? null,
      notes: (i.notes ?? []).map((n) => ({ id: String(n._id), text: n.text, author: person(n.author), at: n.at })),
      history: (i.history ?? []).map((h) => ({ status: h.status, by: person(h.by), at: h.at })),
    }
  );
};

/** null: no such inquiry. Setting the status it already has changes nothing. */
export const setInquiryStatus = async (adminId: string, id: string, status: InquiryStatus) => {
  const now = new Date();
  const done = status === 'resolved' || status === 'closed';
  const result = await ContactInquiry.updateOne(
    { _id: id, status: { $ne: status } },
    [
      {
        $set: {
          status,
          // Closing a resolved one keeps the day it was resolved; opening it again clears it.
          resolvedAt: done ? { $ifNull: ['$resolvedAt', now] } : null,
          history: { $concatArrays: [{ $ifNull: ['$history', []] }, [{ status, by: { $toObjectId: adminId }, at: now }]] },
          updatedAt: now,
        },
      },
    ],
    { updatePipeline: true },
  );
  return { changed: result.modifiedCount === 1, inquiry: await inquiryDetails(id) };
};

/** null: no such inquiry. */
export const addInquiryNote = async (adminId: string, id: string, text: string) => {
  const saved = await ContactInquiry.updateOne({ _id: id }, { $push: { notes: { $each: [{ text, author: adminId, at: new Date() }], $slice: -INQUIRY_NOTES_MAX } } });
  return saved.matchedCount ? inquiryDetails(id) : null;
};
