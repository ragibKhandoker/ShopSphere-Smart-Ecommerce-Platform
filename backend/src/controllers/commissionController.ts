import type { CommissionSettingsResponse, SellerCommissionResponse } from '@shopsphere/shared';
import type { Request } from 'express';
import { validated } from '../middleware/validateMiddleware.ts';
import User from '../models/User.js';
import { recordAudit } from '../services/auditLog.ts';
import { platformCommission, sellersWithOwnRate, setPlatformCommission } from '../services/commission.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import { updateCommissionRequest, updateSellerCommissionRequest } from '../validators/commissionValidator.ts';

// Platform commission (docs/SELLER_ANALYTICS.md): what new orders record as the platform's fee for each seller's
// part. Orders already placed keep the rate they were placed with.

const adminId = (req: Request) => (req as Request & { user: { id: string } }).user.id;

const settings = async () => {
  const [{ rate, updatedAt }, own] = await Promise.all([platformCommission(), sellersWithOwnRate()]);
  return { platformRate: rate, updatedAt, sellersWithOwnRate: own };
};

// GET /api/v1/admin/commission
export const getCommission = async (_req: Request, res: Reply<CommissionSettingsResponse>) => {
  res.json({ success: true, commission: await settings() });
};

// PUT /api/v1/admin/commission   { platformRate }
export const updateCommission = async (req: Request, res: Reply<CommissionSettingsResponse>) => {
  const { platformRate } = validated(req, updateCommissionRequest).body;
  const before = (await platformCommission()).rate;
  await setPlatformCommission(platformRate, adminId(req));
  await recordAudit(
    req,
    {
      action: 'commission.updated',
      category: 'business',
      severity: 'medium',
      description: `Platform commission set to ${platformRate}% (was ${before}%)`,
      resourceType: 'commission_settings',
      metadata: { from: before, to: platformRate },
    },
    { critical: true },
  );
  res.json({ success: true, commission: await settings() });
};

// PATCH /api/v1/admin/sellers/:id/commission   { rate: number | null }
export const updateSellerCommission = async (req: Request, res: Reply<SellerCommissionResponse>) => {
  const { params, body } = validated(req, updateSellerCommissionRequest);
  const before = (await User.findOne({ _id: params.id, role: 'seller' }).select('seller.shopName seller.commissionRate').lean()) as {
    seller?: { shopName?: string; commissionRate?: number | null };
  } | null;
  if (!before?.seller) return fail(res, 404, 'NOT_FOUND', 'Seller not found');
  await User.updateOne({ _id: params.id, role: 'seller' }, body.rate === null ? { $unset: { 'seller.commissionRate': 1 } } : { $set: { 'seller.commissionRate': body.rate } });
  const platform = (await platformCommission()).rate;
  const shopName = before.seller.shopName ?? '';
  await recordAudit(
    req,
    {
      action: 'seller.commission_updated',
      category: 'business',
      severity: 'medium',
      description: body.rate === null ? `${shopName}: back to the platform commission (${platform}%)` : `${shopName}: own commission ${body.rate}%`,
      resourceType: 'seller',
      resourceId: params.id,
      metadata: { shopName, from: before.seller.commissionRate ?? null, to: body.rate },
    },
    { critical: true },
  );
  res.json({
    success: true,
    message: body.rate === null ? `${shopName} pays the platform commission (${platform}%) on new orders` : `${shopName} pays ${body.rate}% on new orders`,
    sellerId: params.id,
    rate: body.rate,
    effectiveRate: body.rate ?? platform,
  });
};
