import type { AcceptanceContext, PolicyVersionRef } from '@shopsphere/shared';
import mongoose from 'mongoose';
import PolicyAcceptance from '../../models/PolicyAcceptance.ts';
import { acceptedBy, publishedPages, summaryJson, type LegalPageDoc } from './legalPages.ts';

// Who agreed to which version of the policies (docs/LEGAL_PAGES.md). An acceptance is only written for something the
// person did: ticking the box on the sign-up form, or pressing Accept. Nobody is ever marked as having agreed.

const applies = (page: LegalPageDoc, role: string) => {
  const who = acceptedBy(page.slug);
  return who === 'everyone' || (who === 'sellers' && role === 'seller');
};

/** The published policies a new customer or seller agrees to. Empty while none is published. */
export const policiesFor = async (role: 'customer' | 'seller'): Promise<PolicyVersionRef[]> =>
  (await publishedPages()).filter((p) => applies(p, role)).map((p) => ({ slug: p.slug, version: p.published!.version }));

/**
 * What the sign-up form sent, against what is published right now. `accepted`: what to record. null: a policy, or its
 * current version, is missing.
 */
export const checkSignUpAcceptance = async (role: 'customer' | 'seller', sent: PolicyVersionRef[] = []) => {
  const needed = await policiesFor(role);
  return needed.every((n) => sent.some((s) => s.slug === n.slug && s.version === n.version)) ? needed : null;
};

export const recordAcceptances = async (userId: unknown, policies: PolicyVersionRef[], acceptanceContext: AcceptanceContext, acceptedAt = new Date()) => {
  if (!policies.length) return;
  await PolicyAcceptance.bulkWrite(
    policies.map(({ slug, version }) => ({
      updateOne: {
        filter: { userId: new mongoose.Types.ObjectId(String(userId)), policySlug: slug, policyVersion: version },
        // The first time counts.
        update: { $setOnInsert: { acceptedAt, acceptanceContext } },
        upsert: true,
      },
    })),
    { ordered: false },
  );
};

/**
 * What a signed-in user still has to agree to: a policy whose latest version that asks for it (`acceptFrom`) is newer
 * than anything they accepted. Small corrections don't ask again. Admins run the shop and aren't asked.
 */
export const pendingPolicies = async ({ id, role }: { id: string; role: string }) => {
  if (role === 'admin') return [];
  const pages = (await publishedPages()).filter((p) => applies(p, role));
  if (!pages.length) return [];
  const accepted = await PolicyAcceptance.aggregate<{ _id: string; latest: number }>([
    { $match: { userId: new mongoose.Types.ObjectId(id), policySlug: { $in: pages.map((p) => p.slug) } } },
    { $group: { _id: '$policySlug', latest: { $max: '$policyVersion' } } },
  ]);
  const latest = new Map(accepted.map((a) => [a._id, a.latest]));
  return pages
    .filter((p) => (latest.get(p.slug) ?? 0) < Math.max(1, p.acceptFrom))
    .map((p) => ({ ...summaryJson(p), previouslyAccepted: latest.has(p.slug), changeNote: p.published!.changeNote }));
};

/** The current version of a policy that applies to this user, or null. */
export const currentPolicy = async (slug: string, role: string) => {
  const page = (await publishedPages()).find((p) => p.slug === slug && applies(p, role));
  return page ? { slug, version: page.published!.version } : null;
};

export const acceptanceOf = async (userId: string, slug: string, version: number) =>
  (await PolicyAcceptance.findOne({ userId, policySlug: slug, policyVersion: version }).lean()) as unknown as { acceptedAt: Date };
