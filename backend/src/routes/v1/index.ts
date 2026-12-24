import express, { type RequestHandler, type Router } from 'express';
import { apiHealth, apiVersion } from '../../controllers/apiVersionController.ts';
import { campaignPricesMiddleware } from '../../services/campaignPricing.ts';
import accountRoutes from '../accountRoutes.ts';
import adminCampaignRoutes from '../adminCampaignRoutes.ts';
import adminDatabaseRoutes from '../adminDatabaseRoutes.ts';
import adminAssistantRoutes from '../adminAssistantRoutes.ts';
import adminFlaggedChatRoutes from '../adminFlaggedChatRoutes.ts';
import adminHelpRoutes from '../adminHelpRoutes.ts';
import adminQuestionRoutes from '../adminQuestionRoutes.ts';
import assistantRoutes from '../assistantRoutes.ts';
import adminRoutes from '../adminRoutes.ts';
import adminAssistantEvaluationRoutes from '../adminAssistantEvaluationRoutes.ts';
import adminModerationRoutes from '../adminModerationRoutes.ts';
import adminPriceAnomalyRoutes from '../adminPriceAnomalyRoutes.ts';
import adminCodRiskRoutes from '../adminCodRiskRoutes.ts';
import codRiskRoutes from '../codRiskRoutes.ts';
import priceAnomalyRoutes from '../priceAnomalyRoutes.ts';
import sellerModerationRoutes from '../sellerModerationRoutes.ts';
import adminSearchAnalyticsRoutes from '../adminSearchAnalyticsRoutes.ts';
import adminSemanticSearchRoutes from '../adminSemanticSearchRoutes.ts';
import auditLogRoutes from '../auditLogRoutes.ts';
import authRoutes from '../authRoutes.js';
import bannerRoutes from '../bannerRoutes.js';
import brandRoutes from '../brandRoutes.ts';
import campaignRoutes from '../campaignRoutes.ts';
import cartRoutes from '../cartRoutes.ts';
import categoryRoutes from '../categoryRoutes.ts';
import chatRoutes from '../chatRoutes.ts';
import consentRoutes from '../consentRoutes.ts';
import couponRoutes from '../couponRoutes.ts';
import guideRoutes from '../guideRoutes.ts';
import helpRoutes from '../helpRoutes.ts';
import homepageRoutes from '../homepageRoutes.ts';
import messageRoutes from '../messageRoutes.ts';
import newsletterRoutes from '../newsletterRoutes.js';
import notificationRoutes from '../notificationRoutes.ts';
import onboardingRoutes from '../onboardingRoutes.ts';
import orderRoutes from '../orderRoutes.ts';
import productQuestionRoutes from '../productQuestionRoutes.ts';
import productRoutes from '../productRoutes.js';
import questionRoutes from '../questionRoutes.ts';
import recommendationRoutes from '../recommendationRoutes.ts';
import referralRoutes from '../referralRoutes.ts';
import reviewRoutes from '../reviewRoutes.ts';
import searchRoutes from '../searchRoutes.ts';
import securityRoutes from '../securityRoutes.ts';
import semanticSearchRoutes from '../semanticSearchRoutes.ts';
import seoRoutes from '../seoRoutes.ts';
import sellerQuestionRoutes from '../sellerQuestionRoutes.ts';
import sellerRoutes from '../sellerRoutes.ts';
import stockNotificationRoutes from '../stockNotificationRoutes.ts';
import storeRoutes from '../storeRoutes.ts';
import testimonialRoutes from '../testimonialRoutes.js';
import userRoutes from '../userRoutes.ts';
import { adminBusinessInfoRoutes, businessInfoRoutes } from '../businessInfoRoutes.ts';
import { adminContactRoutes, contactRoutes } from '../contactRoutes.ts';
import { adminLegalPageRoutes, legalPageRoutes } from '../legalPageRoutes.ts';
import wishlistRoutes from '../wishlistRoutes.ts';

// API version 1 (docs/API_VERSIONING.md): every module of the API, by its path under /api/v1. The routers,
// controllers and services are the app's own; this file only says where each one answers. A future version gets
// its own list (routes/v2/index.ts), reusing the routers that didn't change and swapping the ones that did.
//
// The order matters: a router mounted under another one's path comes first (product Q&A before products,
// the admin and seller sub-sections before /admin and /seller).

/** [path under /api/v1, router]. Read by the validation test and by docs/API_ENDPOINTS.md (scripts/apiRoutes.ts). */
export const V1_MOUNTS: [string, Router][] = [
  ['/auth', authRoutes],
  ['/users', userRoutes],
  ['/orders', orderRoutes],
  ['/wishlist', wishlistRoutes],
  ['/stock-notifications', stockNotificationRoutes],
  ['/notifications', notificationRoutes],
  ['/messages', messageRoutes],
  ['/chat', chatRoutes],
  ['/coupons', couponRoutes],
  ['/referrals', referralRoutes],
  ['/guide', guideRoutes],
  ['/onboarding', onboardingRoutes],
  // Product Q&A (docs/PRODUCT_QA.md), before the routers they sit under.
  ['/products/:productId/questions', productQuestionRoutes],
  ['/questions', questionRoutes],
  ['/seller/questions', sellerQuestionRoutes],
  ['/admin/questions', adminQuestionRoutes],
  ['/admin/campaigns', adminCampaignRoutes],
  // Database maintenance (docs/DATABASE_MAINTENANCE.md).
  ['/admin/database', adminDatabaseRoutes],
  // Shopping assistant and Help Center (docs/AI_TOOL_BASED_ANSWERS.md).
  ['/admin/help-articles', adminHelpRoutes],
  // Smart search evaluation suite (docs/ASSISTANT_EVALUATION.md), before /admin/assistant and /admin.
  ['/admin/assistant-evaluation', adminAssistantEvaluationRoutes],
  ['/admin/moderation', adminModerationRoutes],
  // Odd-price detection (docs/PRICE_ANOMALY.md), before /admin.
  ['/admin/price-anomaly', adminPriceAnomalyRoutes],
  ['/price-anomaly', priceAnomalyRoutes],
  // Fake COD order risk detection (docs/COD_RISK.md), before /admin.
  ['/admin/cod-risk', adminCodRiskRoutes],
  ['/cod-risk', codRiskRoutes],
  ['/seller/moderation', sellerModerationRoutes],
  // "Flagged by System" (docs/FLAGGED_CHATS.md), before /admin.
  ['/admin/flagged-chats', adminFlaggedChatRoutes],
  ['/admin/assistant', adminAssistantRoutes],
  ['/assistant', assistantRoutes],
  // Semantic product search (docs/SEMANTIC_SEARCH.md), before /products and /admin.
  ['/products/semantic-search', semanticSearchRoutes],
  ['/admin/semantic-search', adminSemanticSearchRoutes],
  // Smart search fallback, feedback and analytics (docs/SEARCH_ANALYTICS.md), before /admin.
  ['/admin/search-analytics', adminSearchAnalyticsRoutes],
  // The website's sitemap (docs/SEO.md).
  ['/seo', seoRoutes],
  ['/help', helpRoutes],
  // Legal pages, business details and the contact form (docs/LEGAL_PAGES.md), before /admin.
  ['/legal-pages', legalPageRoutes],
  ['/business-info', businessInfoRoutes],
  ['/contact', contactRoutes],
  ['/admin/legal-pages', adminLegalPageRoutes],
  ['/admin/business-info', adminBusinessInfoRoutes],
  ['/admin/contact-inquiries', adminContactRoutes],
  ['/campaigns', campaignRoutes],
  ['/cart', cartRoutes],
  ['/admin', adminRoutes],
  ['/seller', sellerRoutes],
  ['/stores', storeRoutes],
  ['/reviews', reviewRoutes],
  ['/products', productRoutes],
  ['/search', searchRoutes],
  ['/categories', categoryRoutes],
  ['/brands', brandRoutes],
  ['/banners', bannerRoutes],
  ['/testimonials', testimonialRoutes],
  ['/newsletter', newsletterRoutes],
  ['/consent', consentRoutes],
  ['/account', accountRoutes],
  ['/audit-logs', auditLogRoutes],
  ['/security', securityRoutes],
  ['/homepage', homepageRoutes],
  ['/recommendations', recommendationRoutes],
];

// Product replies for customers show campaign prices from a price list kept for a few seconds (docs/CAMPAIGNS.md).
const PRICED = ['/products', '/search', '/categories', '/brands', '/stores', '/homepage', '/recommendations', '/wishlist', '/campaigns', '/cart', '/assistant'];

const v1 = express.Router();

v1.get(['/', '/version'], apiVersion);
v1.get('/health', apiHealth);
v1.use(PRICED, campaignPricesMiddleware as RequestHandler);
for (const [path, router] of V1_MOUNTS) v1.use(path, router);

export default v1;
