import cors from 'cors';
import express from 'express';
import mongoose from 'mongoose';
import morgan from 'morgan';
import { corsOptions } from './config/cors.ts';
import { errorHandler, notFound } from './middleware/errorMiddleware.ts';
import { generalApiLimiter } from './middleware/rateLimitMiddleware.ts';
import { rejectUnsafeInput } from './middleware/sanitizeMiddleware.ts';
import { securityHeaders } from './middleware/securityHeaders.ts';
import authRoutes from './routes/authRoutes.js';
import bannerRoutes from './routes/bannerRoutes.js';
import brandRoutes from './routes/brandRoutes.ts';
import categoryRoutes from './routes/categoryRoutes.ts';
import couponRoutes from './routes/couponRoutes.ts';
import newsletterRoutes from './routes/newsletterRoutes.js';
import guideRoutes from './routes/guideRoutes.ts';
import onboardingRoutes from './routes/onboardingRoutes.ts';
import notificationRoutes from './routes/notificationRoutes.ts';
import messageRoutes from './routes/messageRoutes.ts';
import chatRoutes from './routes/chatRoutes.ts';
import consentRoutes from './routes/consentRoutes.ts';
import accountRoutes from './routes/accountRoutes.ts';
import auditLogRoutes from './routes/auditLogRoutes.ts';
import securityRoutes from './routes/securityRoutes.ts';
import homepageRoutes from './routes/homepageRoutes.ts';
import recommendationRoutes from './routes/recommendationRoutes.ts';
import campaignRoutes from './routes/campaignRoutes.ts';
import adminCampaignRoutes from './routes/adminCampaignRoutes.ts';
import cartRoutes from './routes/cartRoutes.ts';
import { campaignPricesMiddleware } from './services/campaignPricing.ts';
import productQuestionRoutes from './routes/productQuestionRoutes.ts';
import questionRoutes from './routes/questionRoutes.ts';
import sellerQuestionRoutes from './routes/sellerQuestionRoutes.ts';
import adminQuestionRoutes from './routes/adminQuestionRoutes.ts';
import referralRoutes from './routes/referralRoutes.ts';
import orderRoutes from './routes/orderRoutes.ts';
import adminRoutes from './routes/adminRoutes.ts';
import reviewRoutes from './routes/reviewRoutes.ts';
import searchRoutes from './routes/searchRoutes.ts';
import sellerRoutes from './routes/sellerRoutes.ts';
import productRoutes from './routes/productRoutes.js';
import storeRoutes from './routes/storeRoutes.ts';
import testimonialRoutes from './routes/testimonialRoutes.js';
import uploadRoutes from './routes/uploadRoutes.ts';
import userRoutes from './routes/userRoutes.ts';
import wishlistRoutes from './routes/wishlistRoutes.ts';
import stockNotificationRoutes from './routes/stockNotificationRoutes.ts';

const app = express();

// Behind a proxy (Render, etc.) the visitor's IP is in X-Forwarded-For: trust one hop so the
// rate limits see real IPs. TRUST_PROXY overrides (number of proxy hops; 0 = none).
const trustProxy = process.env.TRUST_PROXY ?? (process.env.NODE_ENV === 'production' ? '1' : '0');
app.set('trust proxy', Number(trustProxy) || false);

// The order matters (docs/SECURITY.md):
//   1. security headers on every response, errors and 429s included (middleware/securityHeaders.ts);
//   2. CORS with credentials (the refresh-token cookie) for the frontend origin(s) in CLIENT_URL only (config/cors.ts);
//   3. the general rate limit, before any body is read, so a flood costs little;
//   4. JSON bodies up to JSON_BODY_LIMIT (default 100kb); bad JSON and bigger bodies get 400 / 413 (errorMiddleware).
//      Only JSON is read: form posts from other sites find no body. Files go through multer (uploadMiddleware);
//   5. no MongoDB operators, prototype keys or NUL characters anywhere in the request (sanitizeMiddleware.ts).
// Each route then checks its own fields with Zod (validateMiddleware.ts) and its own stricter limit.
app.disable('x-powered-by');
app.use(securityHeaders());
app.use(cors(corsOptions));
if (!['production', 'test'].includes(process.env.NODE_ENV)) app.use(morgan('dev'));
app.use('/api', generalApiLimiter);
app.use(express.json({ limit: process.env.JSON_BODY_LIMIT || '100kb', strict: true }));
app.use(rejectUnsafeInput);

app.get('/api', (req, res) => {
  res.json({ name: 'ShopSphere API', status: 'ok' });
});

app.get('/api/health', (req, res) => {
  const connected = mongoose.connection.readyState === 1;
  res.status(connected ? 200 : 503).json({
    status: connected ? 'ok' : 'error',
    database: connected ? 'connected' : 'disconnected',
  });
});

// Product replies for customers show campaign prices from a price list kept for a few seconds (docs/CAMPAIGNS.md).
app.use(
  ['/api/products', '/api/search', '/api/categories', '/api/brands', '/api/stores', '/api/homepage', '/api/recommendations', '/api/wishlist', '/api/campaigns', '/api/cart'],
  campaignPricesMiddleware,
);
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/wishlist', wishlistRoutes);
app.use('/api/stock-notifications', stockNotificationRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/messages', messageRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/coupons', couponRoutes);
app.use('/api/referrals', referralRoutes);
app.use('/api/guide', guideRoutes);
app.use('/api/onboarding', onboardingRoutes);
// Product Q&A (docs/PRODUCT_QA.md), before the routers they sit under.
app.use('/api/products/:productId/questions', productQuestionRoutes);
app.use('/api/questions', questionRoutes);
app.use('/api/seller/questions', sellerQuestionRoutes);
app.use('/api/admin/questions', adminQuestionRoutes);
app.use('/api/admin/campaigns', adminCampaignRoutes);
app.use('/api/campaigns', campaignRoutes);
app.use('/api/cart', cartRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/seller', sellerRoutes);
app.use('/api/stores', storeRoutes);
app.use('/api/reviews', reviewRoutes);
app.use('/api/products', productRoutes);
app.use('/api/search', searchRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/brands', brandRoutes);
app.use('/api/banners', bannerRoutes);
app.use('/api/testimonials', testimonialRoutes);
app.use('/api/newsletter', newsletterRoutes);
app.use('/api/consent', consentRoutes);
app.use('/api/account', accountRoutes);
app.use('/api/audit-logs', auditLogRoutes);
app.use('/api/security', securityRoutes);
app.use('/api/homepage', homepageRoutes);
app.use('/api/recommendations', recommendationRoutes);
// Product photos saved on this server (local storage / fallback); see config/uploadConfig.ts.
app.use('/api/uploads/products', uploadRoutes);

app.use(notFound);
app.use(errorHandler);

export default app;
