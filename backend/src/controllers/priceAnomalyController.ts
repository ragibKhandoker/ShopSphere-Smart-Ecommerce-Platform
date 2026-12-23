import type { PriceAnalyzeResponse, PriceAnomalyDetailResponse, PriceAnomalyListResponse, PriceHistoryResponse, PriceReviewAction, PriceReviewResponse } from '@shopsphere/shared';
import type { Request } from 'express';
import { priceAnomalyConfig } from '../config/priceAnomaly.ts';
import { validated } from '../middleware/validateMiddleware.ts';
import Product from '../models/Product.js';
import { audit } from '../services/auditLog.ts';
import { HELD } from '../services/listingModeration/listing-moderation.service.ts';
import { decideListing } from '../services/listingModeration/reviews.ts';
import { analyzePrice } from '../services/priceAnomaly/priceAnomalyDetection.service.ts';
import { listPriceAnomalies, otherListingFindings, priceAnomalyDetail, priceHistoryOf, setPriceReview } from '../services/priceAnomaly/priceAnomalyRecords.service.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import { analyzeRequest, anomalyRequest, listRequest, priceHistoryRequest, reviewRequest } from '../validators/priceAnomalyValidator.ts';

// Odd-price detection (docs/PRICE_ANOMALY.md): the price check sellers run before saving, the admins' price-review
// queue, and a product's price history. Every analysis is made here, from the database; nothing a client sends about
// risk is trusted.

type Viewer = { id: string; role: 'customer' | 'seller' | 'admin' };
const viewer = (req: Request) => (req as Request & { user: Viewer }).user;
const notFound = (res: Parameters<typeof fail>[0]) => fail(res, 404, 'PRICE_ANOMALY_NOT_FOUND', 'Price alert not found');
const productNotFound = (res: Parameters<typeof fail>[0]) => fail(res, 404, 'PRODUCT_NOT_FOUND', 'Product not found');

// POST /api/v1/price-anomaly/analyze   (approved sellers and admins)
// A proposed price, analysed like a save would analyse it. Sellers see aggregate prices only; admins also see how
// the comparison was made.
export const analyzeProposedPrice = async (req: Request, res: Reply<PriceAnalyzeResponse>) => {
  const { body } = validated(req, analyzeRequest);
  const user = viewer(req);
  let previousPrice: number | null = null;
  let sellerId: string | null = user.role === 'seller' ? user.id : null;
  if (body.productId) {
    // Sellers can only analyse their own listings.
    const product = (await Product.findOne({ _id: body.productId, ...(user.role === 'seller' && { seller: user.id }) })
      .select('price seller')
      .lean()) as { price: number; seller?: unknown } | null;
    if (!product) return productNotFound(res);
    previousPrice = product.price;
    sellerId = product.seller ? String(product.seller) : sellerId;
  }
  const { details, ...analysis } = await analyzePrice({ ...body, productId: body.productId ?? null, sellerId, previousPrice }, priceAnomalyConfig());
  res.json({ success: true, analysis, ...(user.role === 'admin' && { details }) });
};

// GET /api/v1/products/:id/price-history   (the product's seller, and admins)
export const getPriceHistory = async (req: Request, res: Reply<PriceHistoryResponse>) => {
  const { params, query } = validated(req, priceHistoryRequest);
  const user = viewer(req);
  const product = (await Product.findById(params.id).select('seller').lean()) as { seller?: unknown } | null;
  // Someone else's product looks like one that doesn't exist.
  if (!product || (user.role !== 'admin' && String(product.seller ?? '') !== user.id)) return productNotFound(res);
  res.json({ success: true, ...(await priceHistoryOf(params.id, query.page, query.limit)) });
};

// GET /api/v1/admin/price-anomaly
export const listAnomalies = async (req: Request, res: Reply<PriceAnomalyListResponse>) => {
  const { query } = validated(req, listRequest);
  res.json({ success: true, ...(await listPriceAnomalies(query)) });
};

// GET /api/v1/admin/price-anomaly/:id
export const getAnomaly = async (req: Request, res: Reply<PriceAnomalyDetailResponse>) => {
  const detail = await priceAnomalyDetail(validated(req, anomalyRequest).params.id);
  if (!detail?.item) return notFound(res);
  const { doc: _doc, item, ...rest } = detail;
  res.json({ success: true, item, ...rest });
};

const MESSAGES: Record<PriceReviewAction, string> = {
  approve: 'Price approved.',
  reject: 'Listing rejected. The seller was told why.',
  request_clarification: 'Clarification requested. The seller was asked about the price.',
  false_positive: 'Marked as a false positive: the price is fine.',
  note: 'Note added.',
};

// PATCH /api/v1/admin/price-anomaly/:id/review
// approve / false_positive: the alert is closed, and a listing held only for its price is published. reject and
// request_clarification change the listing through the moderation workflow (the seller is notified with the reason).
// note: an internal note only.
export const reviewAnomaly = async (req: Request, res: Reply<PriceReviewResponse>) => {
  const { params, body } = validated(req, reviewRequest);
  const adminId = viewer(req).id;
  const reason = body.reason?.trim() ?? '';
  const detail = await priceAnomalyDetail(params.id);
  if (!detail?.item) return notFound(res);
  const productId = String(detail.doc.product);
  let message = MESSAGES[body.action];

  if (body.action === 'reject' || body.action === 'request_clarification') {
    const outcome = await decideListing(productId, body.action === 'reject' ? 'reject' : 'request_changes', reason, adminId);
    if (!outcome.ok && outcome.why === 'changed') return fail(res, 409, 'PRICE_REVIEW_CONFLICT', 'The listing changed a moment ago. Reload it, then decide again.');
    if (!outcome.ok && outcome.why === 'not_found') return productNotFound(res);
  } else if (body.action === 'approve' || body.action === 'false_positive') {
    const findings = await otherListingFindings(productId);
    if (findings.status && HELD.includes(findings.status as (typeof HELD)[number]) && findings.status !== 'rejected') {
      if (findings.others === 0) {
        const outcome = await decideListing(productId, 'approve', reason || 'The price was checked by an administrator.', adminId);
        if (!outcome.ok && outcome.why === 'changed') return fail(res, 409, 'PRICE_REVIEW_CONFLICT', 'The listing changed a moment ago. Reload it, then decide again.');
        if (outcome.ok) message += ' Nothing else held the listing, so it is on sale now.';
      } else {
        message += ` The listing has ${findings.others} other moderation finding${findings.others === 1 ? '' : 's'}; decide ${findings.others === 1 ? 'it' : 'them'} in Listing moderation.`;
      }
    }
  }
  await setPriceReview(params.id, body.action, reason, adminId);
  audit(req, {
    action: body.action === 'reject' ? 'listing.rejected' : 'price_anomaly.reviewed',
    category: 'business',
    description: `Price alert ${body.action.replace('_', ' ')}: ${detail.item.productTitle}`,
    resourceType: 'product',
    resourceId: productId,
    metadata: { alert: params.id, action: body.action, riskScore: detail.item.riskScore, riskLevel: detail.item.riskLevel },
  });
  const updated = await priceAnomalyDetail(params.id);
  if (!updated?.item) return notFound(res);
  res.json({ success: true, item: updated.item, message });
};
