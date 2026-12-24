import type { BusinessInfoResponse, PublicBusinessInfoResponse } from '@shopsphere/shared';
import type { Request } from 'express';
import type { AuthUser } from '../middleware/authMiddleware.ts';
import { validated } from '../middleware/validateMiddleware.ts';
import { clearToolCache } from '../services/assistant/tools/registry.ts';
import { recordAudit } from '../services/auditLog.ts';
import { adminBusinessInfo, publicBusinessInfo, saveBusinessInfo } from '../services/legal/businessInfo.ts';
import type { Reply } from '../utils/apiResponse.ts';
import { businessInfoRequest } from '../validators/businessInfoValidator.ts';

// The shop's contact details and business decisions (docs/LEGAL_PAGES.md).

// GET /api/v1/business-info   (contact details and social profiles only)
export const getBusinessInfo = async (_req: Request, res: Reply<PublicBusinessInfoResponse>) => {
  res.json({ success: true, info: await publicBusinessInfo() });
};

// GET /api/v1/admin/business-info
export const getAdminBusinessInfo = async (_req: Request, res: Reply<BusinessInfoResponse>) => {
  res.json({ success: true, ...(await adminBusinessInfo()) });
};

// PUT /api/v1/admin/business-info
export const putBusinessInfo = async (req: Request, res: Reply<BusinessInfoResponse>) => {
  const { body } = validated(req, businessInfoRequest);
  const fields = await saveBusinessInfo((req as Request & { user: AuthUser }).user.id, body);
  if (fields.length) {
    // The shopping assistant's cached contact details.
    clearToolCache();
    // Which ones, not their values.
    await recordAudit(req, { action: 'business_info.updated', category: 'business', severity: 'medium', description: 'Business details updated', resourceType: 'business_info', metadata: { fields } }, { critical: true });
  }
  res.json({ success: true, ...(await adminBusinessInfo()) });
};
