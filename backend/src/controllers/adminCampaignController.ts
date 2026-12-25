import type { AdminCampaignListResponse, AdminCampaignResponse, ApiMessage, CampaignProductOptionsResponse, SaveCampaignResponse } from '@shopsphere/shared';
import type { Request, Response } from 'express';
import { uploadConfig } from '../config/uploadConfig.ts';
import type { AuthUser } from '../middleware/authMiddleware.ts';
import { uploadedImages } from '../middleware/uploadMiddleware.ts';
import { validated } from '../middleware/validateMiddleware.ts';
import { audit } from '../services/auditLog.ts';
import {
  adminCampaignDetails,
  adminCampaigns,
  campaignProductOptions,
  changeCampaignStatus,
  createCampaign,
  deleteCampaign,
  setCampaignBanner,
  updateCampaign,
  type CampaignAction,
  type CampaignProblem,
} from '../services/campaigns.ts';
import { cleanupUploadedImages, ImageError, uploadImage, validateImageFiles } from '../services/imageStorage.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import {
  adminCampaignsRequest,
  campaignActionRequest,
  campaignBannerRequest,
  campaignProductOptionsRequest,
  campaignRequest,
  createCampaignRequest,
  updateCampaignRequest,
} from '../validators/campaignValidator.ts';

// Admin: flash sales and campaigns (docs/CAMPAIGNS.md), at /api/v1/admin/campaigns. Only admins get here
// (authMiddleware + authorize('admin') on the router); who did it always comes from the access token.

const me = (req: Request) => (req as Request & { user: AuthUser }).user;

const refused = (res: Response, p: CampaignProblem) =>
  fail(res, p.status, p.code, p.message, { ...(p.errors && { errors: p.errors }), ...(p.productId && { productId: p.productId }) });

const notFound = (res: Response) => fail(res, 404, 'CAMPAIGN_NOT_FOUND', 'Campaign not found');

const detailsReply = async (res: Reply<SaveCampaignResponse>, id: string, status: number, message: string, warning?: string) => {
  const campaign = await adminCampaignDetails(id);
  if (!campaign) return notFound(res);
  res.status(status).json({ success: true, message, campaign, serverTime: new Date().toISOString(), ...(warning && { warning }) } as never);
};

// GET /api/v1/admin/campaigns?status=&type=&search=&page=&limit=
export const listCampaigns = async (req: Request, res: Reply<AdminCampaignListResponse>) => {
  const { query } = validated(req, adminCampaignsRequest);
  const result = await adminCampaigns(query);
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, ...result, serverTime: new Date().toISOString() });
};

// GET /api/v1/admin/campaigns/product-options?search=&category=&startAt=&endAt=&exclude=&page=&limit=
export const listProductOptions = async (req: Request, res: Reply<CampaignProductOptionsResponse>) => {
  const { query } = validated(req, campaignProductOptionsRequest);
  res.json({ success: true, ...(await campaignProductOptions(query)) });
};

// GET /api/v1/admin/campaigns/:id
export const getCampaign = async (req: Request, res: Reply<AdminCampaignResponse>) => {
  const { id } = validated(req, campaignRequest).params;
  const campaign = await adminCampaignDetails(id);
  if (!campaign) return notFound(res);
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, campaign, serverTime: new Date().toISOString() });
};

// POST /api/v1/admin/campaigns
export const postCampaign = async (req: Request, res: Reply<SaveCampaignResponse>) => {
  const { body } = validated(req, createCampaignRequest);
  const result = await createCampaign(body, me(req).id);
  if ('problem' in result) return refused(res, result.problem);
  audit(req, {
    action: 'campaign.created',
    category: 'business',
    description: `Campaign “${body.name}” created (${body.status})`,
    resourceType: 'campaign',
    resourceId: result.id,
    metadata: { status: body.status, products: body.products.length, startAt: body.startAt.toISOString(), endAt: body.endAt.toISOString() },
  });
  await detailsReply(res, result.id, 201, body.status === 'scheduled' ? 'Campaign scheduled' : 'Draft saved');
};

// PUT /api/v1/admin/campaigns/:id
export const putCampaign = async (req: Request, res: Reply<SaveCampaignResponse>) => {
  const { params, body } = validated(req, updateCampaignRequest);
  const result = await updateCampaign(params.id, body, me(req).id);
  if ('problem' in result) return refused(res, result.problem);
  // A banner uploaded earlier and now replaced by a link: removed from storage.
  if (result.replacedBanner) void cleanupUploadedImages([result.replacedBanner]).catch(() => {});
  audit(req, {
    action: 'campaign.updated',
    category: 'business',
    description: `Campaign “${body.name}” updated`,
    resourceType: 'campaign',
    resourceId: params.id,
    metadata: { products: body.products.length, endAt: body.endAt.toISOString() },
  });
  await detailsReply(res, params.id, 200, 'Campaign saved');
};

const ACTION_DONE: Record<CampaignAction, string> = { pause: 'Campaign paused', resume: 'Campaign resumed', cancel: 'Campaign cancelled' };
const ACTION_AUDIT = { pause: 'campaign.paused', resume: 'campaign.resumed', cancel: 'campaign.cancelled' } as const;

/** PATCH /api/v1/admin/campaigns/:id/pause | resume | cancel   { note? } */
export const campaignAction = (action: CampaignAction) => async (req: Request, res: Reply<SaveCampaignResponse>) => {
  const { params, body } = validated(req, campaignActionRequest);
  const result = await changeCampaignStatus(params.id, action, me(req).id, body?.note ?? '');
  if ('problem' in result) return refused(res, result.problem);
  audit(req, {
    action: ACTION_AUDIT[action],
    category: 'business',
    severity: action === 'cancel' ? 'low' : 'info',
    description: `Campaign “${result.name}”: ${ACTION_DONE[action].toLowerCase()}`,
    resourceType: 'campaign',
    resourceId: params.id,
    metadata: { status: result.status, ...(body?.note && { note: body.note.slice(0, 200) }) },
  });
  await detailsReply(res, params.id, 200, ACTION_DONE[action]);
};

// DELETE /api/v1/admin/campaigns/:id   Drafts and cancelled campaigns without orders.
export const removeCampaign = async (req: Request, res: Reply<ApiMessage>) => {
  const { id } = validated(req, campaignRequest).params;
  const result = await deleteCampaign(id);
  if ('problem' in result) return refused(res, result.problem);
  if (result.banner) void cleanupUploadedImages([result.banner]).catch(() => {});
  audit(req, {
    action: 'campaign.deleted',
    category: 'business',
    severity: 'low',
    description: `Campaign “${result.name}” deleted`,
    resourceType: 'campaign',
    resourceId: id,
  });
  res.json({ success: true, message: 'Campaign deleted' });
};

// PUT /api/v1/admin/campaigns/:id/banner   multipart/form-data, one JPG / PNG / WEBP in "images".
export const putCampaignBanner = async (req: Request, res: Reply<SaveCampaignResponse>) => {
  const { id } = validated(req, campaignBannerRequest).params;
  const cfg = { ...uploadConfig(), maxImages: 1, cloudinaryFolder: 'campaigns' };
  let stored;
  try {
    const [file] = await validateImageFiles(uploadedImages(req), cfg);
    if (!file) return fail(res, 400, 'VALIDATION_ERROR', 'Choose a banner picture', { errors: { image: 'Choose a banner picture' } });
    stored = await uploadImage(file, cfg);
  } catch (err) {
    if (!(err instanceof ImageError)) throw err;
    return fail(res, err.status, err.code, err.message, { errors: { image: err.message } });
  }
  const result = await setCampaignBanner(id, stored.image, me(req).id);
  if ('problem' in result) {
    await cleanupUploadedImages([stored.image], { checkReferences: false });
    return refused(res, result.problem);
  }
  if (result.replaced) void cleanupUploadedImages([result.replaced]).catch(() => {});
  await detailsReply(
    res,
    id,
    200,
    'Banner saved',
    stored.fallbackReason ? 'Cloudinary was unavailable, so the banner was saved on the server instead.' : undefined,
  );
};
