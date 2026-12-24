import type {
  AdminLegalPage,
  AdminLegalPageSummary,
  LegalPage as LegalPageJson,
  LegalPageStatus,
  LegalPageSummary,
  LegalPageVersionSummary,
  PreviewLegalPageRequest,
  PublishLegalPageRequest,
  SaveLegalPageRequest,
  UpdateLegalPageRequest,
} from '@shopsphere/shared';
import type mongoose from 'mongoose';
import LegalPage, { ACCEPTED_BY, isSystemPage, legalPath } from '../../models/LegalPage.ts';
import LegalPageVersion from '../../models/LegalPageVersion.ts';
import PolicyAcceptance from '../../models/PolicyAcceptance.ts';
import type { BeforeJson } from '../../utils/apiResponse.ts';
import { fillIn, legalFacts, missingIn, tokenList, unknownTokens, type LegalFacts } from './facts.ts';

// Legal pages: reading the published ones, and the admins' drafts, publishing and history (docs/LEGAL_PAGES.md).

type Id = mongoose.Types.ObjectId;
type By = Id | { _id: Id; name?: string } | null | undefined;

export interface PublishedDoc {
  version: number;
  title: string;
  description: string;
  content: string;
  seoTitle: string;
  seoDescription: string;
  sourceTitle: string;
  sourceDescription: string;
  sourceContent: string;
  changeNote: string;
  requiresAcceptance: boolean;
  publishedAt: Date;
  publishedBy?: By;
}

export interface LegalPageDoc {
  _id: Id;
  slug: string;
  title: string;
  description: string;
  content: string;
  seoTitle: string;
  seoDescription: string;
  status: LegalPageStatus;
  version: number;
  publishedAt: Date | null;
  published: PublishedDoc | null;
  acceptFrom: number;
  hasDraftChanges: boolean;
  revision: number;
  updatedAt: Date;
  updatedBy?: By;
}

/** 409: somebody else was faster, the address is in use, or there is nothing to publish. */
export class LegalPageConflict extends Error {
  field?: string;
  constructor(message: string, field?: string) {
    super(message);
    this.field = field;
  }
}

/** 400: the text uses a placeholder that doesn't exist. */
export class UnknownPlaceholder extends Error {
  field: string;
  constructor(field: string, names: string[]) {
    super(`Unknown placeholder: ${names.map((n) => `{{${n}}}`).join(', ')}`);
    this.field = field;
  }
}

const person = (by: By) => (by && typeof by === 'object' && 'name' in by ? { id: String(by._id), name: by.name ?? '' } : null);
export const acceptedBy = (slug: string) => (Object.hasOwn(ACCEPTED_BY, slug) ? ACCEPTED_BY[slug] : null);

// ---------- Public: only ever the published snapshot ----------

const PUBLIC = { status: 'published', published: { $ne: null } } as const;

export const summaryJson = (p: LegalPageDoc): BeforeJson<LegalPageSummary> => ({
  slug: p.slug,
  path: legalPath(p.slug),
  title: p.published!.title,
  description: p.published!.description,
  version: p.published!.version,
  publishedAt: p.published!.publishedAt,
  acceptedBy: acceptedBy(p.slug),
});

export const publishedPages = async () => (await LegalPage.find(PUBLIC).sort({ createdAt: 1, _id: 1 }).select('slug published acceptFrom').lean()) as unknown as LegalPageDoc[];

export const publishedPage = async (slug: string): Promise<BeforeJson<LegalPageJson> | null> => {
  const page = (await LegalPage.findOne({ ...PUBLIC, slug }).lean()) as unknown as LegalPageDoc | null;
  if (!page?.published) return null;
  const { content, seoTitle, seoDescription } = page.published;
  return { ...summaryJson(page), content, seoTitle, seoDescription };
};

// ---------- Admin ----------

/** Would publishing the same text again give other words? Then a fact it quotes has changed since. */
const factsChanged = ({ published: p }: LegalPageDoc, facts: LegalFacts) => Boolean(p) && (fillIn(p!.sourceContent, facts) !== p!.content || fillIn(p!.sourceDescription, facts) !== p!.description);

const adminSummary = (p: LegalPageDoc, facts: LegalFacts): BeforeJson<AdminLegalPageSummary> => ({
  id: String(p._id),
  slug: p.slug,
  path: legalPath(p.slug),
  title: fillIn(p.title, facts),
  status: p.status,
  version: p.version,
  publishedAt: p.publishedAt,
  hasDraftChanges: p.hasDraftChanges,
  factsChanged: p.status === 'published' && factsChanged(p, facts),
  system: isSystemPage(p.slug),
  acceptedBy: acceptedBy(p.slug),
  missing: missingIn(`${p.description}\n${p.content}`, facts),
  updatedAt: p.updatedAt,
  updatedBy: person(p.updatedBy),
});

const adminJson = (p: LegalPageDoc, facts: LegalFacts): BeforeJson<AdminLegalPage> => ({
  ...adminSummary(p, facts),
  title: p.title,
  description: p.description,
  content: p.content,
  seoTitle: p.seoTitle,
  seoDescription: p.seoDescription,
  revision: p.revision,
});

const find = async (id: string) => (await LegalPage.findById(id).populate('updatedBy', 'name').lean()) as unknown as LegalPageDoc | null;

export const adminPages = async () => {
  const [pages, facts] = await Promise.all([LegalPage.find().sort({ createdAt: 1, _id: 1 }).populate('updatedBy', 'name').lean() as unknown as Promise<LegalPageDoc[]>, legalFacts()]);
  return { pages: pages.map((p) => adminSummary(p, facts)), tokens: tokenList(facts) };
};

export const adminPage = async (id: string) => {
  const [page, facts] = await Promise.all([find(id), legalFacts()]);
  return page && adminJson(page, facts);
};

const TEXTS = ['title', 'description', 'content', 'seoTitle', 'seoDescription'] as const;

const checkTokens = (fields: Partial<Record<(typeof TEXTS)[number], string>>, facts: LegalFacts) => {
  for (const name of TEXTS) {
    const unknown = unknownTokens(fields[name] ?? '', facts);
    if (unknown.length) throw new UnknownPlaceholder(name, unknown);
  }
};

const slugOf = (title: string) =>
  title
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);

/** Words the API uses under /legal-pages. */
const RESERVED = ['pending-acceptance'];

export const createPage = async (adminId: string, { slug, ...texts }: SaveLegalPageRequest) => {
  const facts = await legalFacts();
  checkTokens(texts, facts);
  const address = slug || slugOf(fillIn(texts.title, facts));
  if (!address) throw new LegalPageConflict('Give the page a web address with letters or numbers', 'slug');
  if (RESERVED.includes(address)) throw new LegalPageConflict('This web address can’t be used', 'slug');
  try {
    const page = await LegalPage.create({ ...texts, slug: address, status: 'draft', updatedBy: adminId });
    return (await adminPage(String(page._id)))!;
  } catch (err) {
    if ((err as { code?: number }).code === 11000) throw new LegalPageConflict('Another page already uses this web address', 'slug');
    throw err;
  }
};

const CHANGED = 'Somebody else changed this page meanwhile. Reload it to see the latest text.';

/** Saves the draft. What visitors see doesn't change. null: no such page. */
export const updatePage = async (adminId: string, id: string, { revision, ...texts }: UpdateLegalPageRequest) => {
  const [page, facts] = await Promise.all([find(id), legalFacts()]);
  if (!page) return null;
  checkTokens(texts, facts);
  const next = { ...page, ...texts };
  const p = page.published;
  // Back to the published text: nothing left to publish.
  const same =
    p !== null &&
    next.title === p.sourceTitle &&
    next.description === p.sourceDescription &&
    next.content === p.sourceContent &&
    fillIn(next.seoTitle, facts) === p.seoTitle &&
    fillIn(next.seoDescription, facts) === p.seoDescription;
  const saved = await LegalPage.updateOne({ _id: id, revision }, { $set: { ...texts, updatedBy: adminId, hasDraftChanges: !same }, $inc: { revision: 1 } }, { runValidators: true });
  if (!saved.modifiedCount) throw new LegalPageConflict(CHANGED);
  return adminPage(id);
};

export const previewPage = async (body: PreviewLegalPageRequest) => {
  const facts = await legalFacts();
  const { title, description = '', content } = body;
  checkTokens({ title, description, content }, facts);
  return { title: fillIn(title, facts), description: fillIn(description, facts), content: fillIn(content, facts), missing: missingIn(`${description}\n${content}`, facts) };
};

/** The published version's own record. Written after the page itself, and again whenever it turns out to be missing. */
const keepVersion = async (page: Pick<LegalPageDoc, '_id' | 'slug' | 'published'>) => {
  if (!page.published) return;
  try {
    await LegalPageVersion.updateOne({ page: page._id, version: page.published.version }, { $setOnInsert: { ...page.published, page: page._id, slug: page.slug } }, { upsert: true });
  } catch (err) {
    if ((err as { code?: number }).code !== 11000) throw err;
  }
};

/**
 * Makes the reviewed draft the public page, as a new version. The page changes in one step, so visitors see the old
 * version or the new one, never a mixture. null: no such page.
 */
export const publishPage = async (adminId: string, id: string, { revision, changeNote = '', requiresAcceptance = false }: PublishLegalPageRequest) => {
  const [page, facts] = await Promise.all([find(id), legalFacts()]);
  if (!page) return null;
  if (page.revision !== revision) throw new LegalPageConflict(CHANGED);
  checkTokens(page, facts);
  if (page.status === 'published' && !page.hasDraftChanges && !factsChanged(page, facts)) throw new LegalPageConflict('This text is already published');
  // The outgoing version must be in the history before it is replaced.
  await keepVersion(page);

  const now = new Date();
  const version = page.version + 1;
  const policy = acceptedBy(page.slug) !== null;
  // Nobody has agreed to anything before the first version.
  const asks = policy && (version === 1 || requiresAcceptance);
  const published = {
    version,
    title: fillIn(page.title, facts),
    description: fillIn(page.description, facts),
    content: fillIn(page.content, facts),
    seoTitle: fillIn(page.seoTitle, facts),
    seoDescription: fillIn(page.seoDescription, facts),
    sourceTitle: page.title,
    sourceDescription: page.description,
    sourceContent: page.content,
    changeNote,
    requiresAcceptance: asks,
    publishedAt: now,
    publishedBy: adminId,
  };
  const saved = (await LegalPage.findOneAndUpdate(
    { _id: id, revision, version: page.version },
    { $set: { status: 'published', version, publishedAt: now, published, hasDraftChanges: false, updatedBy: adminId, ...(asks && { acceptFrom: version }) }, $inc: { revision: 1 } },
    { returnDocument: 'after' },
  ).lean()) as unknown as LegalPageDoc | null;
  if (!saved) throw new LegalPageConflict(CHANGED);
  await keepVersion(saved);
  return adminPage(id);
};

/** Takes it off the site. Its versions and who accepted them stay. null: no such page, or it isn't published. */
export const archivePage = async (adminId: string, id: string) => {
  const saved = await LegalPage.updateOne({ _id: id, status: 'published' }, { $set: { status: 'archived', updatedBy: adminId }, $inc: { revision: 1 } });
  return saved.modifiedCount ? adminPage(id) : null;
};

/** Only a page an admin added that was never public: there is nothing to keep. */
export const deletePage = async (id: string) => {
  const page = await find(id);
  if (!page || isSystemPage(page.slug)) return false;
  return (await LegalPage.deleteOne({ _id: id, version: 0 })).deletedCount === 1;
};

// ---------- History ----------

type VersionDoc = PublishedDoc & { _id: Id };

const versionJson = (v: VersionDoc, acceptances: number): BeforeJson<LegalPageVersionSummary> => ({
  version: v.version,
  title: v.title,
  changeNote: v.changeNote,
  requiresAcceptance: v.requiresAcceptance,
  publishedAt: v.publishedAt,
  publishedBy: person(v.publishedBy),
  acceptances,
});

export const pageVersions = async (id: string) => {
  const page = await find(id);
  if (!page) return null;
  await keepVersion(page);
  const [versions, counts] = await Promise.all([
    LegalPageVersion.find({ page: id }).sort({ version: -1 }).select('-content -sourceContent').populate('publishedBy', 'name').lean() as unknown as Promise<VersionDoc[]>,
    PolicyAcceptance.aggregate<{ _id: number; n: number }>([{ $match: { policySlug: page.slug } }, { $group: { _id: '$policyVersion', n: { $sum: 1 } } }]),
  ]);
  const byVersion = new Map(counts.map((c) => [c._id, c.n]));
  return versions.map((v) => versionJson(v, byVersion.get(v.version) ?? 0));
};

export const pageVersion = async (id: string, version: number) => {
  const doc = (await LegalPageVersion.findOne({ page: id, version }).populate('publishedBy', 'name').lean()) as unknown as (VersionDoc & { slug: string }) | null;
  if (!doc) return null;
  const acceptances = await PolicyAcceptance.countDocuments({ policySlug: doc.slug, policyVersion: version });
  const { description, content, seoTitle, seoDescription } = doc;
  return { ...versionJson(doc, acceptances), description, content, seoTitle, seoDescription };
};

/** Puts an earlier version's text, placeholders and all, into the draft. It becomes public when it is published again. */
export const restoreVersion = async (adminId: string, id: string, version: number) => {
  const doc = (await LegalPageVersion.findOne({ page: id, version }).lean()) as unknown as VersionDoc | null;
  if (!doc) return null;
  const { sourceTitle: title, sourceDescription: description, sourceContent: content, seoTitle, seoDescription } = doc;
  await LegalPage.updateOne({ _id: id }, { $set: { title, description, content, seoTitle, seoDescription, hasDraftChanges: true, updatedBy: adminId }, $inc: { revision: 1 } });
  return adminPage(id);
};
