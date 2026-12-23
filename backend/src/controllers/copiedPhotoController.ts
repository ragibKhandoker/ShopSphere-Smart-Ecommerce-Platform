import type {
  CopiedPhotoDecisionResponse,
  CopiedPhotoDetailResponse,
  CopiedPhotoListResponse,
  HashReprocessResponse,
  ImageHashStatsResponse,
  PhotoCheckResponse,
} from '@shopsphere/shared';
import type { Request } from 'express';
import { imageHashingConfig } from '../config/imageHashing.ts';
import { uploadedImages } from '../middleware/uploadMiddleware.ts';
import { validated } from '../middleware/validateMiddleware.ts';
import { audit } from '../services/auditLog.ts';
import {
  checkPhoto,
  hashStats,
  listMatches,
  listingClearable,
  matchDetail,
  setMatchStatus,
  startReprocess,
  type PhotoDecision,
} from '../services/imageHashing/copied-photo-detection.service.ts';
import { ImageHashError } from '../services/imageHashing/image-hashing.service.ts';
import { loadPhoto, ImageSourceError } from '../services/imageHashing/imageSource.ts';
import { kickModerationWorker } from '../services/listingModeration/worker.ts';
import { writeAudit } from '../services/listingModeration/listing-moderation.service.ts';
import { decideListing } from '../services/listingModeration/reviews.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import { checkPhotoRequest, matchDecisionRequest, matchesRequest, matchRejectRequest, matchRequest, reprocessRequest } from '../validators/copiedPhotoValidator.ts';

// Copied-photo detection (docs/COPIED_PHOTOS.md): checking a photo, the admin's review of photo matches, and the
// maintenance of the photo hashes.

const viewer = (req: Request) => (req as Request & { user: { id: string; role: string } }).user;
const notFound = (res: Parameters<typeof fail>[0]) => fail(res, 404, 'PHOTO_MATCH_NOT_FOUND', 'Photo match not found');
const disabled = (res: Parameters<typeof fail>[0]) => fail(res, 503, 'IMAGE_HASHING_DISABLED', 'Photo checks are turned off (IMAGE_HASHING_ENABLED=false).');

// POST /api/v1/products/images/check-duplicates   (approved sellers and admins)
// A photo link, or (admins) one uploaded photo. Nothing is saved; the hashes are computed here, never sent by the client.
export const checkDuplicates = async (req: Request, res: Reply<PhotoCheckResponse>) => {
  if (!imageHashingConfig().enabled) return disabled(res);
  const { body } = validated(req, checkPhotoRequest);
  const file = uploadedImages(req)[0];
  if (!file && !body.imageUrl) {
    return fail(res, 400, 'VALIDATION_ERROR', 'Send a photo link (imageUrl) or a photo file', { errors: { imageUrl: 'Enter a photo link starting with https://' } });
  }
  try {
    const bytes = file ? file.buffer : await loadPhoto({ url: body.imageUrl!, provider: 'external', publicId: '' });
    const report = await checkPhoto(bytes, viewer(req), body.productId);
    res.json({ success: true, ...report });
  } catch (err) {
    if (err instanceof ImageSourceError || err instanceof ImageHashError) {
      const status = err instanceof ImageHashError && (err.code === 'too_large' || err.code === 'dimensions') ? 413 : 422;
      return fail(res, status, 'PHOTO_UNREADABLE', err.message, { errors: { [file ? 'images' : 'imageUrl']: err.message } });
    }
    throw err;
  }
};

// GET /api/v1/admin/moderation/copied-images
export const listCopiedPhotos = async (req: Request, res: Reply<CopiedPhotoListResponse>) => {
  const { query } = validated(req, matchesRequest);
  res.json({ success: true, ...(await listMatches(query)) });
};

// GET /api/v1/admin/moderation/copied-images/:id
export const getCopiedPhoto = async (req: Request, res: Reply<CopiedPhotoDetailResponse>) => {
  const detail = await matchDetail(validated(req, matchRequest).params.id);
  if (!detail) return notFound(res);
  res.json({ success: true, ...detail });
};

const AUDIT_ACTION = {
  approve: 'photo_authorized',
  reject: 'photo_confirmed',
  'false-positive': 'photo_false_positive',
  flag: 'photo_flagged',
  whitelist: 'photo_whitelisted',
} as const;

const MESSAGES: Record<PhotoDecision, string> = {
  approve: 'Marked as a legitimate shared photo.',
  reject: 'Confirmed as unauthorized photo reuse.',
  'false-positive': 'Marked as a false positive: the photos aren’t the same.',
  flag: 'Flagged as suspicious for follow-up.',
  whitelist: 'The photo was whitelisted: any listing may use it.',
};

/**
 * One decision on a photo match. reject also rejects the listing (with the reason, which the seller reads). approve,
 * false-positive and whitelist approve the listing too when nothing else holds it (approveListing, default true).
 */
const decide = (decision: PhotoDecision) => async (req: Request, res: Reply<CopiedPhotoDecisionResponse>) => {
  const { params, body } = decision === 'reject' ? validated(req, matchRejectRequest) : validated(req, matchDecisionRequest);
  const reason = body.reason ?? '';
  const adminId = viewer(req).id;
  const doc = await setMatchStatus(params.id, decision, reason, adminId);
  if (!doc) return notFound(res);
  await writeAudit({
    product: doc.product,
    seller: doc.seller,
    actor: adminId,
    actorRole: 'admin',
    action: AUDIT_ACTION[decision],
    reason: reason || MESSAGES[decision],
    photoMatch: doc._id,
  });
  audit(req, {
    action: decision === 'reject' ? 'listing.rejected' : 'listing.photo_reviewed',
    category: 'business',
    description: `Photo match ${decision}: ${params.id}`,
    resourceType: 'product',
    resourceId: String(doc.product),
    metadata: { match: params.id, decision },
  });

  let message = MESSAGES[decision];
  const approveListing = (body as { approveListing?: boolean }).approveListing ?? true;
  if (decision === 'reject') {
    const outcome = await decideListing(String(doc.product), 'reject', reason, adminId);
    message += outcome.ok ? ' The listing was rejected and the seller was told why.' : outcome.why === 'changed' ? ' The listing changed a moment ago: reload it before deciding it.' : '';
  } else if (decision !== 'flag' && approveListing && (await listingClearable(doc.product))) {
    const outcome = await decideListing(String(doc.product), 'approve', reason || 'The photo match was cleared by an administrator.', adminId);
    if (outcome.ok) message += ' Nothing else held the listing, so it is on sale now.';
  }
  const detail = await matchDetail(params.id);
  if (!detail) return notFound(res);
  res.json({ success: true, match: detail.match, listingStatus: detail.match.listingStatus, message });
};

export const approveCopiedPhoto = decide('approve');
export const rejectCopiedPhoto = decide('reject');
export const falsePositiveCopiedPhoto = decide('false-positive');
export const flagCopiedPhoto = decide('flag');
export const whitelistCopiedPhoto = decide('whitelist');

// GET /api/v1/admin/moderation/image-hash-stats
export const getHashStats = async (_req: Request, res: Reply<ImageHashStatsResponse>) => {
  res.json({ success: true, stats: await hashStats() });
};

// POST /api/v1/admin/moderation/reprocess-image-hashes
export const reprocessHashes = async (req: Request, res: Reply<HashReprocessResponse>) => {
  if (!imageHashingConfig().enabled) return disabled(res);
  const { scope } = validated(req, reprocessRequest).body;
  const result = await startReprocess(scope, viewer(req).id);
  if (!result) return fail(res, 409, 'HASH_REPROCESS_RUNNING', 'Photos are already being reprocessed. Wait for that run to finish.');
  kickModerationWorker();
  audit(req, {
    action: 'image_hashes.reprocessed',
    category: 'business',
    description: `Photo hashes queued for reprocessing (${scope})`,
    resourceType: 'system',
    metadata: { scope, queued: result.queued, removed: result.removed },
  });
  res.json({
    success: true,
    ...result,
    message: result.queued ? `${result.queued} photo${result.queued === 1 ? ' was' : 's were'} queued. They are hashed in the background.` : 'Nothing needed reprocessing.',
  });
};
