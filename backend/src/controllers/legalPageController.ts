import type {
  AcceptPolicyResponse,
  AdminLegalPageListResponse,
  AdminLegalPageResponse,
  ApiMessage,
  LegalPageListResponse,
  LegalPageResponse,
  LegalPageVersionResponse,
  LegalPageVersionsResponse,
  PendingAcceptanceResponse,
  PreviewLegalPageResponse,
} from '@shopsphere/shared';
import type { Request, Response } from 'express';
import type { AuthUser } from '../middleware/authMiddleware.ts';
import { validated } from '../middleware/validateMiddleware.ts';
import { recordAudit } from '../services/auditLog.ts';
import { acceptanceOf, currentPolicy, pendingPolicies, recordAcceptances } from '../services/legal/acceptance.ts';
import {
  adminPage,
  adminPages,
  archivePage,
  createPage,
  deletePage,
  LegalPageConflict,
  pageVersion,
  pageVersions,
  previewPage,
  publishedPage,
  publishedPages,
  publishPage,
  restoreVersion,
  summaryJson,
  UnknownPlaceholder,
  updatePage,
} from '../services/legal/legalPages.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import {
  acceptPolicyRequest,
  adminLegalPageRequest,
  archiveLegalPageRequest,
  createLegalPageRequest,
  legalPageRequest,
  legalPageVersionRequest,
  previewLegalPageRequest,
  publishLegalPageRequest,
  restoreLegalPageRequest,
  updateLegalPageRequest,
} from '../validators/legalPageValidator.ts';

// Legal pages (docs/LEGAL_PAGES.md): the published ones for everyone, agreeing to them, and the admins' editor.

const me = (req: Request) => (req as Request & { user: AuthUser }).user;
const notFound = (res: Response, what = 'Page') => fail(res, 404, 'LEGAL_PAGE_NOT_FOUND', `${what} not found`);

/** The two expected refusals of the editor. */
const refused = (res: Response, err: unknown) => {
  if (err instanceof LegalPageConflict) return fail(res, 409, 'LEGAL_PAGE_CONFLICT', err.message, err.field ? { errors: { [err.field]: err.message } } : {});
  if (err instanceof UnknownPlaceholder) return fail(res, 400, 'VALIDATION_ERROR', err.message, { errors: { [err.field]: err.message } });
  throw err;
};

// ---------- Public ----------

// GET /api/v1/legal-pages
export const getLegalPages = async (_req: Request, res: Reply<LegalPageListResponse>) => {
  res.json({ success: true, pages: (await publishedPages()).map(summaryJson) });
};

// GET /api/v1/legal-pages/:slug   (a draft or archived page answers like a missing one)
export const getLegalPage = async (req: Request, res: Reply<LegalPageResponse>) => {
  const page = await publishedPage(validated(req, legalPageRequest).params.slug);
  if (!page) return notFound(res);
  res.json({ success: true, page });
};

// ---------- Agreeing to policies ----------

// GET /api/v1/legal-pages/pending-acceptance
export const getPendingAcceptance = async (req: Request, res: Reply<PendingAcceptanceResponse>) => {
  res.json({ success: true, policies: await pendingPolicies(me(req)) });
};

// POST /api/v1/legal-pages/:slug/accept   body: { version }: the one that was shown
export const acceptPolicy = async (req: Request, res: Reply<AcceptPolicyResponse>) => {
  const { params, body } = validated(req, acceptPolicyRequest);
  const { id, role } = me(req);
  const policy = await currentPolicy(params.slug, role);
  if (!policy) return notFound(res);
  if (policy.version !== body.version) return fail(res, 409, 'POLICY_VERSION_OUTDATED', 'A newer version of this policy was published. Please read it before you accept.');
  await recordAcceptances(id, [policy], body.context ?? 'policy_update');
  // The first time counts, also when Accept is pressed twice.
  const { acceptedAt } = await acceptanceOf(id, policy.slug, policy.version);
  res.json({ success: true, acceptance: { ...policy, acceptedAt } });
};

// ---------- Admin ----------

const record = (req: Request, action: 'legal_page.created' | 'legal_page.updated' | 'legal_page.published' | 'legal_page.archived' | 'legal_page.deleted', description: string, page: { id: string; slug: string; version: number }, metadata = {}) =>
  recordAudit(req, { action, category: 'business', severity: action === 'legal_page.published' || action === 'legal_page.archived' ? 'medium' : 'info', description, resourceType: 'legal_page', resourceId: page.id, metadata: { slug: page.slug, version: page.version, ...metadata } }, { critical: true });

// GET /api/v1/admin/legal-pages
export const getAdminLegalPages = async (_req: Request, res: Reply<AdminLegalPageListResponse>) => {
  res.json({ success: true, ...(await adminPages()) });
};

// GET /api/v1/admin/legal-pages/:id
export const getAdminLegalPage = async (req: Request, res: Reply<AdminLegalPageResponse>) => {
  const page = await adminPage(validated(req, adminLegalPageRequest).params.id);
  if (!page) return notFound(res);
  res.json({ success: true, page });
};

// POST /api/v1/admin/legal-pages
export const postLegalPage = async (req: Request, res: Reply<AdminLegalPageResponse>) => {
  const { body } = validated(req, createLegalPageRequest);
  try {
    const page = await createPage(me(req).id, body);
    await record(req, 'legal_page.created', `Legal page “${page.title}” created as a draft`, page);
    res.status(201).json({ success: true, page });
  } catch (err) {
    return refused(res, err);
  }
};

// PATCH /api/v1/admin/legal-pages/:id   (the draft; what visitors see doesn't change)
export const patchLegalPage = async (req: Request, res: Reply<AdminLegalPageResponse>) => {
  const { params, body } = validated(req, updateLegalPageRequest);
  try {
    const page = await updatePage(me(req).id, params.id, body);
    if (!page) return notFound(res);
    await record(req, 'legal_page.updated', `Draft of “${page.title}” updated`, page, { fields: Object.keys(body).filter((k) => k !== 'revision') });
    res.json({ success: true, page });
  } catch (err) {
    return refused(res, err);
  }
};

// POST /api/v1/admin/legal-pages/preview   (as it would look published now; saves nothing)
export const postLegalPagePreview = async (req: Request, res: Reply<PreviewLegalPageResponse>) => {
  try {
    res.json({ success: true, preview: await previewPage(validated(req, previewLegalPageRequest).body) });
  } catch (err) {
    return refused(res, err);
  }
};

// POST /api/v1/admin/legal-pages/:id/publish
export const postLegalPagePublish = async (req: Request, res: Reply<AdminLegalPageResponse>) => {
  const { params, body } = validated(req, publishLegalPageRequest);
  try {
    const page = await publishPage(me(req).id, params.id, body);
    if (!page) return notFound(res);
    await record(req, 'legal_page.published', `“${page.title}” published as version ${page.version}`, page, {
      requiresAcceptance: Boolean(body.requiresAcceptance),
      unconfirmed: page.missing.map((m) => m.token),
    });
    res.json({ success: true, page });
  } catch (err) {
    return refused(res, err);
  }
};

// POST /api/v1/admin/legal-pages/:id/archive
export const postLegalPageArchive = async (req: Request, res: Reply<AdminLegalPageResponse>) => {
  const page = await archivePage(me(req).id, validated(req, archiveLegalPageRequest).params.id);
  if (!page) return notFound(res, 'Published page');
  await record(req, 'legal_page.archived', `“${page.title}” taken off the site`, page);
  res.json({ success: true, page });
};

// DELETE /api/v1/admin/legal-pages/:id   (only an added page that was never published)
export const removeLegalPage = async (req: Request, res: Reply<ApiMessage>) => {
  const { id } = validated(req, adminLegalPageRequest).params;
  const page = await adminPage(id);
  if (!page) return notFound(res);
  if (!(await deletePage(id))) return fail(res, 409, 'LEGAL_PAGE_CONFLICT', 'Only an added page that was never published can be deleted. Archive this one instead.');
  await record(req, 'legal_page.deleted', `Legal page “${page.title}” deleted`, page);
  res.json({ success: true, message: 'Page deleted' });
};

// GET /api/v1/admin/legal-pages/:id/versions
export const getLegalPageVersions = async (req: Request, res: Reply<LegalPageVersionsResponse>) => {
  const versions = await pageVersions(validated(req, adminLegalPageRequest).params.id);
  if (!versions) return notFound(res);
  res.json({ success: true, versions });
};

// GET /api/v1/admin/legal-pages/:id/versions/:version
export const getLegalPageVersion = async (req: Request, res: Reply<LegalPageVersionResponse>) => {
  const { id, version } = validated(req, legalPageVersionRequest).params;
  const found = await pageVersion(id, version);
  if (!found) return notFound(res, 'Version');
  res.json({ success: true, version: found });
};

// POST /api/v1/admin/legal-pages/:id/versions/:version/restore   (into the draft)
export const postLegalPageRestore = async (req: Request, res: Reply<AdminLegalPageResponse>) => {
  const { id, version } = validated(req, restoreLegalPageRequest).params;
  const page = await restoreVersion(me(req).id, id, version);
  if (!page) return notFound(res, 'Version');
  await record(req, 'legal_page.updated', `Version ${version} of “${page.title}” put back into the draft`, page, { restored: version });
  res.json({ success: true, page });
};
