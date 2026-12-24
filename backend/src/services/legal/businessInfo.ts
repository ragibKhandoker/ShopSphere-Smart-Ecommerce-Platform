import type { BusinessInfo as Info, PublicBusinessInfo } from '@shopsphere/shared';
import type mongoose from 'mongoose';
import BusinessInfo, { BUSINESS_FIELDS, BUSINESS_INFO_ID } from '../../models/BusinessInfo.ts';

// The shop's business details (docs/LEGAL_PAGES.md): contact details, social profiles, and the decisions the policies
// quote. Whatever nobody has filled in is '', and stays visibly missing for the admins.

type Id = mongoose.Types.ObjectId;
type Stored = Partial<Info> & { updatedAt?: Date; updatedBy?: { _id: Id; name?: string } | null };

const PUBLIC: (keyof PublicBusinessInfo)[] = ['contactEmail', 'contactPhone', 'contactAddress', 'supportHours', 'facebookUrl', 'instagramUrl', 'youtubeUrl', 'xUrl'];

const complete = (doc: Partial<Info> | null) => Object.fromEntries(Object.keys(BUSINESS_FIELDS).map((k) => [k, doc?.[k as keyof Info] ?? ''])) as unknown as Info;

let current = complete(null);

/** As last read. For code that can't wait for the database; refreshed at every read. */
export const currentBusinessInfo = () => current;

export const loadBusinessInfo = async (): Promise<Info> => {
  current = complete((await BusinessInfo.findById(BUSINESS_INFO_ID).lean()) as Partial<Info> | null);
  return current;
};

export const publicBusinessInfo = async (): Promise<PublicBusinessInfo> => {
  const info = await loadBusinessInfo();
  return Object.fromEntries(PUBLIC.map((k) => [k, info[k]])) as unknown as PublicBusinessInfo;
};

export const adminBusinessInfo = async () => {
  const doc = (await BusinessInfo.findById(BUSINESS_INFO_ID).populate('updatedBy', 'name').lean()) as Stored | null;
  const by = doc?.updatedBy;
  return { info: complete(doc), updatedAt: doc?.updatedAt ?? null, updatedBy: by ? { id: String(by._id), name: by.name ?? '' } : null };
};

/** Saves them all. Returns the names of the ones that changed. */
export const saveBusinessInfo = async (adminId: string, info: Info) => {
  const before = await loadBusinessInfo();
  const changed = (Object.keys(BUSINESS_FIELDS) as (keyof Info)[]).filter((k) => before[k] !== info[k]);
  if (changed.length) {
    await BusinessInfo.updateOne({ _id: BUSINESS_INFO_ID }, { $set: { ...info, updatedBy: adminId } }, { upsert: true, runValidators: true });
    await loadBusinessInfo();
  }
  return changed;
};
