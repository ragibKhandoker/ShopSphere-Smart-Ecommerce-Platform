import type { AdminConsentListResponse, ConsentResponse, ConsentStatsResponse } from '@shopsphere/shared';
import type { Request } from 'express';
import { validated } from '../middleware/validateMiddleware.ts';
import { consentStats, getConsent, listConsent, saveConsent } from '../services/consent.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import { forgetBrowsing } from '../services/productEngagement.ts';
import { forgetGuest, signedInId } from '../utils/visitor.ts';
import { consentRequest, listConsentRequest, saveConsentRequest } from '../validators/consentValidator.ts';

// Cookie consent (docs/COOKIE_CONSENT.md). The visitor's browser saves its decision; admins see totals and
// anonymous records. Knowing a record's random id is what lets a browser read or change it.

// POST /api/v1/consent   { consentId, version, functional, analytics, marketing }
export const putConsent = async (req: Request, res: Reply<ConsentResponse>) => {
  const { body } = validated(req, saveConsentRequest);
  const { record, created } = await saveConsent(body);
  // Analytics withdrawn (or never given): the counting cookie goes too, and so does a signed-in account's
  // browsing history kept for its For You shelf.
  if (!body.analytics) {
    forgetGuest(req, res);
    const userId = signedInId(req);
    if (userId) await forgetBrowsing(userId);
  }
  res.status(created ? 201 : 200).json({ success: true, consent: record });
};

// GET /api/v1/consent/:consentId
export const getConsentById = async (req: Request, res: Reply<ConsentResponse>) => {
  const record = await getConsent(validated(req, consentRequest).params.consentId);
  if (!record) return fail(res, 404, 'NOT_FOUND', 'Consent record not found');
  res.json({ success: true, consent: record });
};

// GET /api/v1/admin/consent?search=&status=&version=&granted=&denied=&sortBy=&sortOrder=&page=&limit=
export const getConsentRecords = async (req: Request, res: Reply<AdminConsentListResponse>) => {
  res.json({ success: true, ...(await listConsent(validated(req, listConsentRequest).query)) });
};

// GET /api/v1/admin/consent/stats
export const getConsentStats = async (_req: Request, res: Reply<ConsentStatsResponse>) => {
  res.json({ success: true, stats: await consentStats() });
};
