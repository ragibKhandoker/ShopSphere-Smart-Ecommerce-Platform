import type { AdminConsentRecord, ConsentChoices, ConsentRecord, ConsentStats, ConsentStatus, SaveConsentRequest } from '@shopsphere/shared';
import ConsentRecordModel, { MAX_HISTORY, RETENTION_MS } from '../models/ConsentRecord.ts';
import { skipFor } from '../validators/commonValidator.ts';
import type { ConsentFilters } from '../validators/consentValidator.ts';

// Consent records (docs/COOKIE_CONSENT.md). One per browser, found by the random id in its consent cookie.
// A change adds to its history; saving the same choices again changes nothing.

type Doc = ConsentChoices & {
  consentId: string;
  status: ConsentStatus;
  version: string;
  consentedAt: Date;
  createdAt: Date;
  history?: unknown[];
};

export const statusOf = ({ functional, analytics, marketing }: ConsentChoices): ConsentStatus =>
  functional && analytics && marketing ? 'accepted_all' : !functional && !analytics && !marketing ? 'rejected_optional' : 'customized';

const toRecord = (doc: Doc): ConsentRecord => ({
  consentId: doc.consentId,
  necessary: true,
  functional: doc.functional,
  analytics: doc.analytics,
  marketing: doc.marketing,
  status: doc.status,
  version: doc.version,
  consentedAt: doc.consentedAt.toISOString(),
  createdAt: doc.createdAt.toISOString(),
});

const sameDecision = (doc: Doc, body: SaveConsentRequest) =>
  doc.version === body.version && doc.functional === body.functional && doc.analytics === body.analytics && doc.marketing === body.marketing;

/** Creates or updates this browser's record. `created`: it is the browser's first decision. */
export const saveConsent = async (body: SaveConsentRequest, retry = true): Promise<{ record: ConsentRecord; created: boolean }> => {
  const existing = await ConsentRecordModel.findOne({ consentId: body.consentId }).lean<Doc>();
  if (existing && sameDecision(existing, body)) return { record: toRecord(existing), created: false };

  const now = new Date();
  const choices = { functional: body.functional, analytics: body.analytics, marketing: body.marketing };
  const decision = { ...choices, status: statusOf(choices), version: body.version, at: now };
  try {
    const doc = await ConsentRecordModel.findOneAndUpdate(
      { consentId: body.consentId },
      {
        $set: { ...choices, status: decision.status, version: body.version, consentedAt: now, deleteAt: new Date(now.getTime() + RETENTION_MS) },
        $push: { history: { $each: [decision], $slice: -MAX_HISTORY } },
      },
      { upsert: true, returnDocument: 'after', lean: true },
    );
    return { record: toRecord(doc as unknown as Doc), created: !existing };
  } catch (err) {
    // Two first saves at the same moment: the other one created it, so this one updates it.
    if ((err as { code?: number }).code === 11000 && retry) return saveConsent(body, false);
    throw err;
  }
};

export const getConsent = async (consentId: string) => {
  const doc = await ConsentRecordModel.findOne({ consentId }).lean<Doc>();
  return doc ? toRecord(doc) : null;
};

/** Admins see the start of an id only: enough to tell records apart, not enough to change one. */
const ID_SHOWN = 8;

const filterFor = (f: ConsentFilters) => {
  const filter: Record<string, unknown> = {};
  // Hexadecimal and dashes only (the validator), so the prefix is safe in a pattern.
  if (f.search) filter.consentId = { $regex: `^${f.search}` };
  if (f.status !== 'all') filter.status = f.status;
  if (f.version) filter.version = f.version;
  if (f.granted) filter[f.granted] = true;
  if (f.denied) filter[f.denied] = f.granted === f.denied ? { $in: [] } : false;
  return filter;
};

export const listConsent = async (f: ConsentFilters) => {
  const filter = filterFor(f);
  const order = f.sortOrder === 'asc' ? 1 : -1;
  const [docs, total] = await Promise.all([
    ConsentRecordModel.find(filter)
      .sort({ [f.sortBy]: order, _id: order })
      .skip(skipFor(f))
      .limit(f.limit)
      .select('consentId functional analytics marketing status version consentedAt createdAt history')
      .lean<Doc[]>(),
    ConsentRecordModel.countDocuments(filter),
  ]);
  const records: AdminConsentRecord[] = docs.map((d) => ({
    idPrefix: d.consentId.slice(0, ID_SHOWN),
    functional: d.functional,
    analytics: d.analytics,
    marketing: d.marketing,
    status: d.status,
    version: d.version,
    consentedAt: d.consentedAt.toISOString(),
    createdAt: d.createdAt.toISOString(),
    changes: Math.max(0, (d.history?.length ?? 1) - 1),
  }));
  return { records, total, page: f.page, pages: Math.max(1, Math.ceil(total / f.limit)) };
};

export const consentStats = async (): Promise<ConsentStats> => {
  const yes = (field: string) => ({ $sum: { $cond: [`$${field}`, 1, 0] } });
  const is = (status: ConsentStatus) => ({ $sum: { $cond: [{ $eq: ['$status', status] }, 1, 0] } });
  const [[totals], versions] = await Promise.all([
    ConsentRecordModel.aggregate<Omit<ConsentStats, 'byVersion'>>([
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          acceptedAll: is('accepted_all'),
          rejectedOptional: is('rejected_optional'),
          customized: is('customized'),
          functionalEnabled: yes('functional'),
          analyticsEnabled: yes('analytics'),
          marketingEnabled: yes('marketing'),
        },
      },
      { $project: { _id: 0 } },
    ]),
    ConsentRecordModel.aggregate<{ _id: string; count: number; latest: Date }>([
      { $group: { _id: '$version', count: { $sum: 1 }, latest: { $max: '$consentedAt' } } },
      { $sort: { latest: -1 } },
      { $limit: 20 },
    ]),
  ]);
  const empty = { total: 0, acceptedAll: 0, rejectedOptional: 0, customized: 0, functionalEnabled: 0, analyticsEnabled: 0, marketingEnabled: 0 };
  return { ...empty, ...totals, byVersion: versions.map((v) => ({ version: v._id, count: v.count })) };
};
