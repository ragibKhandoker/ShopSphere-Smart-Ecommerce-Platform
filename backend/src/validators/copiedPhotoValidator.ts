import * as z from 'zod';
import { PHOTO_MATCH_LEVELS, PHOTO_MATCH_RELATIONS, PHOTO_MATCH_STATUSES } from '../models/CopiedImageMatch.ts';
import { idInUrl, objectId, optionalInUrl, paging } from './commonValidator.ts';

// Copied-photo detection (docs/COPIED_PHOTOS.md). Strict: unknown fields are refused. Hashes are never accepted from a
// client: every hash is computed on the server from the photo itself.

const clean = (v: string) => v.replace(/[\p{Cc}\s]+/gu, ' ').trim();
const note = z.string('reason must be a text').overwrite(clean).max(2000, 'reason can be at most 2000 characters');

/** POST /products/images/check-duplicates: a photo link (or, for admins, one uploaded file in "images"). */
export const checkPhotoRequest = {
  body: z
    .strictObject({
      imageUrl: z
        .string('imageUrl must be a text')
        .trim()
        .max(2000, 'The photo link is too long')
        .regex(/^https?:\/\/\S+$/i, 'Enter a photo link starting with https://')
        .optional(),
      /** The listing being edited, left out of the matches. */
      productId: objectId('productId must be a valid id').optional(),
    })
    .optional()
    .default({}),
};

export const matchesRequest = {
  query: z.strictObject({
    status: optionalInUrl(z.enum(['all', ...PHOTO_MATCH_STATUSES], 'Unknown status').default('open')),
    level: optionalInUrl(z.enum(PHOTO_MATCH_LEVELS, 'Unknown level').optional()),
    relation: optionalInUrl(z.enum(PHOTO_MATCH_RELATIONS, 'Unknown relation').optional()),
    productId: optionalInUrl(objectId('productId must be a product id').optional()),
    ...paging(20, 100),
  }),
};

const matchParams = z.object({ id: idInUrl('Photo match not found', 'PHOTO_MATCH_NOT_FOUND', 404) });

export const matchRequest = { params: matchParams };

/** approve, false-positive, flag, whitelist: an optional note; approve / false-positive may also approve the listing. */
export const matchDecisionRequest = {
  params: matchParams,
  body: z
    .strictObject({
      reason: note.optional(),
      approveListing: z.boolean('approveListing must be true or false').optional(),
    })
    .optional()
    .default({}),
};

/** reject: the seller reads the reason. */
export const matchRejectRequest = {
  params: matchParams,
  body: z.strictObject({ reason: note.min(5, 'Give a reason of at least 5 characters: the seller will read it') }),
};

export const reprocessRequest = {
  body: z.strictObject({ scope: z.enum(['missing', 'outdated', 'failed', 'all'], 'scope must be missing, outdated, failed or all') }),
};
