import 'dotenv/config';
import http from 'node:http';
import mongoose from 'mongoose';
import app from './src/app.js';
import connectDB from './src/config/db.js';
import { isCloudinaryConfigured } from './src/config/cloudinary.ts';
import { describePush } from './src/config/firebase.ts';
import { verifyMailer } from './src/config/mailer.ts';
import { attachRealtime } from './src/config/socket.ts';
import { uploadConfig } from './src/config/uploadConfig.ts';
import seedIfEmpty from './src/seed/seedIfEmpty.js';
import { linkProductsToCategories } from './src/services/categoryTree.ts';
import { startAccountJobs } from './src/services/accountJobs.ts';
import { startCampaignScheduler } from './src/services/campaignScheduler.ts';
import { startMessageScheduler } from './src/services/adminMessages.ts';
import { sendsHere, startEmailWorker } from './src/services/emailService.ts';
import { addMissingFulfillments } from './src/services/fulfillments.ts';
import { finishRestocks } from './src/services/inventory.ts';
import { baselineCustomerAlerts, sweepCustomerAlertsQuietly } from './src/services/customerAlerts.ts';
import { baselineStockAlerts, sweepStockAlertsNowAndThen } from './src/services/stockAlerts.ts';
import { queueMissedOrderEmails } from './src/services/orderNotifications.ts';
import { sweepReferrals } from './src/services/referralRewards.ts';
import { sweepRestocks } from './src/services/stockNotifications.ts';
import { resumeWelcomes } from './src/services/welcome.ts';
import { ensureAdminAccount } from './src/services/adminAccount.ts';
import { ensureChatSuperAdmin } from './src/services/chatFlags/administration.ts';
import { backfillLastLogins } from './src/services/adminUsers.ts';
import { flushMonitoring } from './src/services/monitoring.ts';
import { startMaintenanceScheduler } from './src/services/maintenance/scheduler.ts';
import { maintenanceConfig } from './src/config/databaseMaintenance.ts';
import { assertDataEncryptionReady } from './src/services/dataEncryption.ts';
import { checkStoredEncryption } from './src/services/dataEncryptionStatus.ts';
import { addStarterHelpArticles } from './src/services/help/starterArticles.ts';
import { addStarterLegalPages } from './src/services/legal/starterPages.ts';
import { loadBusinessInfo } from './src/services/legal/businessInfo.ts';
import { assistantConfig } from './src/config/assistant.ts';
import { semanticSearchConfig } from './src/config/semanticSearch.ts';
import { searchAnalyticsConfig } from './src/config/searchAnalytics.ts';
import { stopSearchRecorder } from './src/services/searchAnalytics/recorder.ts';
import { startEvaluationWorker } from './src/services/assistantEvaluation/runner.ts';
import { startModerationWorker } from './src/services/listingModeration/worker.ts';
import { startEmbeddingWorker } from './src/services/semanticSearch/embeddingJobs.ts';
import { searchIndexStates } from './src/services/semanticSearch/searchIndexes.ts';

const PORT = process.env.PORT || 3000;

const start = async () => {
  try {
    const jwtSecret = process.env.JWT_ACCESS_SECRET || process.env.JWT_SECRET;
    if (!jwtSecret) {
      throw new Error('JWT_ACCESS_SECRET is not set. Add it to backend/.env (see .env.example).');
    }
    if (jwtSecret.length < 32) {
      console.warn(' ⚠️  JWT_ACCESS_SECRET is short: use at least 32 random characters (see .env.example).');
    }
    if (process.env.NODE_ENV === 'production' && !process.env.CLIENT_URL) {
      console.warn(' ⚠️  CLIENT_URL is not set: sign-in works only for a frontend served from this API’s own origin.');
    }
    // Phone numbers, addresses and dates of birth are stored encrypted (docs/DATA_ENCRYPTION_MIGRATION.md):
    // without a valid DATA_ENCRYPTION_KEY the server doesn't start.
    const encryption = assertDataEncryptionReady();

    // Product photos: say where they will be stored, and warn when that can't last.
    const images = uploadConfig();
    if (images.provider === 'cloudinary' && !isCloudinaryConfigured()) {
      console.warn(
        images.localFallback
          ? ' ⚠️  Cloudinary is not configured: product photos will be saved in ' + images.localDir + ' (local fallback).'
          : ' ⚠️  Cloudinary is not configured and ENABLE_LOCAL_FALLBACK=false: product photo uploads will fail.',
      );
    }
    if (process.env.NODE_ENV === 'production' && (images.provider === 'local' || images.localFallback)) {
      console.warn(' ⚠️  Local photo storage is on: LOCAL_UPLOAD_DIR must be on a persistent disk, or photos are lost on redeploy.');
    }

    const conn = await connectDB();

    // Data already encrypted must be readable with this key (another key would split the data in two), and
    // plain text from before the migration is pointed out.
    const stored = await checkStoredEncryption();
    if (stored.plainLeft.length) {
      console.warn(` ⚠️  Personal data from before encryption is still plain text in: ${stored.plainLeft.join(', ')}.`);
      console.warn('    Back up the database, then: npm run migration:encrypt:dry-run and npm run migration:encrypt');
    }
    if (stored.damaged) console.warn(' ⚠️  Some encrypted values failed their integrity check: npm run migration:encrypt:dry-run lists them.');

    if (process.env.AUTO_SEED !== 'false') {
      const seeded = await seedIfEmpty();
      if (seeded.length) console.log(`🌱 Empty database: added demo ${seeded.join(', ')}`);
    }

    // The Help Center's first articles, each added once (docs/AI_TOOL_BASED_ANSWERS.md). Admins can change or delete them.
    if (process.env.HELP_STARTER_ARTICLES !== 'false') {
      const articles = await addStarterHelpArticles();
      if (articles) console.log(`📚 Added ${articles} starter Help Center articles`);
    }

    // The six legal pages, each added once as a draft for the owner to review (docs/LEGAL_PAGES.md).
    const legalPages = await addStarterLegalPages();
    if (legalPages) console.log(`📄 Added ${legalPages} legal page drafts: review and publish them under Admin > Legal pages`);
    await loadBusinessInfo();

    // Products from before categories had ids: link them to their category (by its slug).
    const linked = await linkProductsToCategories();
    if (linked) console.log(`🔗 Linked ${linked} products to their categories`);

    // Orders from before each seller had their own part: add the parts. Nothing else about them changes.
    const prepared = await addMissingFulfillments();
    if (prepared) console.log(`🔗 Added seller packages to ${prepared} older orders`);

    // Accounts from before sign-ins were recorded: their last sign-in from the sessions still stored.
    const backfilled = await backfillLastLogins();
    if (backfilled) console.log(`🔗 Found the last sign-in of ${backfilled} older accounts`);

    // The admin account from ADMIN_EMAIL / ADMIN_PASSWORD, created on the first start.
    const admin = await ensureAdminAccount();
    if (admin.status === 'created') console.log(`👤 Admin account created: ${admin.email}`);
    if (admin.status === 'invalid') console.warn(` ⚠️  Admin account not created: ${admin.reason}.`);
    if (admin.status === 'not-admin') {
      console.warn(` ⚠️  ADMIN_EMAIL belongs to a customer or seller account. To promote it: npm run make-admin -- ${admin.email}`);
    }

    // Flagged chats (docs/FLAGGED_CHATS.md): somebody has to be able to give the other admins access.
    const chatAdmin = await ensureChatSuperAdmin();
    if (chatAdmin) console.log(`🛡️  ${chatAdmin} now has super access to flagged chats and can give it to other admins`);

    // Before the first order: what is low already is not news (docs/INVENTORY_ALERTS.md).
    await baselineStockAlerts();
    // The same for customers: today's prices and stock are the starting point (docs/CUSTOMER_ALERTS.md).
    await baselineCustomerAlerts();

    // Express and Socket.IO (live notifications) on one port.
    const server = http.createServer(app);
    attachRealtime(server);

    server.listen(PORT, () => {
      console.log('\n======================================================');
      console.log(' 🛒 ShopSphere Backend is running!');
      console.log(` ➜  Local URL:   http://localhost:${PORT}`);
      console.log(` ➜  API:         http://localhost:${PORT}/api`);
      console.log(` ➜  Live:        ws://localhost:${PORT}/socket.io`);
      console.log(` ➜  Database:    ✅ MongoDB Atlas (${conn.connection.name})`);
      console.log(` ➜  Encryption:  AES-256-GCM for personal data (key id ${encryption.keyId})`);
      const assistant = assistantConfig();
      console.log(` ➜  Assistant:   ${assistant.enabled ? `on (${assistant.model}${process.env.ANTHROPIC_API_KEY ? '' : ', no ANTHROPIC_API_KEY: using the ant auth login sign-in if there is one'})` : 'off (ASSISTANT_ENABLED=false)'}`);
      const semantic = semanticSearchConfig();
      console.log(` ➜  Smart search: ${!semantic.enabled ? 'off (SEMANTIC_SEARCH_ENABLED=false)' : semantic.configured ? `on (${semantic.model}, ${semantic.dimensions} dimensions)` : 'keywords only (no OPENAI_API_KEY: see docs/SEMANTIC_SEARCH.md)'}`);
      const analytics = searchAnalyticsConfig();
      console.log(` ➜  Search analytics: ${analytics.enabled ? `on (kept ${analytics.retentionDays} days, feedback on Smart search results)` : 'off (SEARCH_ANALYTICS_ENABLED=false)'}`);
      console.log('======================================================\n');
      // Semantic search: say once whether the Atlas indexes are there (docs/SEMANTIC_SEARCH.md).
      if (semantic.configured) {
        void searchIndexStates({ fresh: true }).then(({ vector, text, problem }) => {
          if (vector !== 'ready') console.warn(` ⚠️  Smart search: the vector index is ${vector}${problem ? ` (${problem})` : ''}. Run: npm run search:indexes`);
          else if (text !== 'ready') console.warn(` ⚠️  Smart search: the Atlas Search text index is ${text}: keywords use the regular search. Run: npm run search:indexes`);
        });
      }
      // Sign-up codes go out by email: say right away if SMTP isn't usable.
      verifyMailer();
      describePush();
      // Retries failed emails and sends the ones a restart left waiting. Also puts back in stock what a
      // cancellation couldn't, if the server stopped halfway, and emails the customers waiting for a product
      // that came back without anybody noticing (docs/STOCK_NOTIFICATIONS.md), and tells sellers about low
      // stock that nobody reported (docs/INVENTORY_ALERTS.md), and customers about flash sales that started on
      // something they saved (docs/CUSTOMER_ALERTS.md), and finishes referrals and reminds people of coupons that
      // are about to expire (docs/REFERRALS.md). With EMAIL_WORKER=separate the emails are
      // sent by `npm run email:worker` instead, and this server only queues them.
      const stopEmails = startEmailWorker(() => Promise.all([queueMissedOrderEmails(), resumeWelcomes(), sweepReferrals(), finishRestocks().then(sweepRestocks).then(sweepStockAlertsNowAndThen).then(sweepCustomerAlertsQuietly)]), {
        send: sendsHere(),
      });
      console.log(` ➜  Emails:      ${sendsHere() ? 'sent by this server, in the background' : 'queued here, sent by the email worker'}`);
      // Data downloads, their expiry, and the deletion of closed accounts after the grace period.
      const stopAccountJobs = startAccountJobs();
      // Flash sales and campaigns: starts and ends them on schedule (prices never wait for it: docs/CAMPAIGNS.md).
      const stopCampaigns = process.env.CAMPAIGN_SCHEDULER === 'off' ? async () => {} : startCampaignScheduler();
      // Admin messages: sends scheduled ones when due, and goes on with any a restart stopped (docs/ADMIN_MESSAGES.md).
      const stopMessages = process.env.MESSAGE_SCHEDULER === 'off' ? async () => {} : startMessageScheduler();
      // Database maintenance: scheduled backups and automatic clean-ups, and tidying up after a stopped backup or
      // restore (docs/DATABASE_MAINTENANCE.md). MAINTENANCE_SCHEDULER=off on all but one server if you like.
      const stopMaintenance = maintenanceConfig().schedulerOn ? startMaintenanceScheduler() : async () => {};
      // Semantic search: embeds new and edited products in the background (docs/SEMANTIC_SEARCH.md).
      const stopEmbeddings = startEmbeddingWorker();
      // Search evaluation runs queued by admins, in the background (docs/ASSISTANT_EVALUATION.md).
      const stopEvaluations = startEvaluationWorker();
      // Listing moderation: the AI provider's background checks (docs/LISTING_MODERATION.md).
      const stopModeration = startModerationWorker();
      stopGracefully(server, async () => {
        await stopEvaluations();
        await stopModeration();
        await stopEmbeddings();
        // Search events still waiting in memory are written before the database closes (docs/SEARCH_ANALYTICS.md).
        await stopSearchRecorder();
        await stopMaintenance();
        await stopMessages();
        await stopCampaigns();
        await stopAccountJobs();
        await stopEmails();
      });
    });
  } catch (err) {
    console.error('\n======================================================');
    console.error(' ❌ ShopSphere Backend failed to start!');
    console.error(` ➜  Reason: ${err.message}`);
    if (err.name === 'DataEncryptionError') {
      console.error('    Set DATA_ENCRYPTION_KEY in backend/.env (the same key on every server');
      console.error('    of this database): see docs/DATA_ENCRYPTION_MIGRATION.md.');
    } else {
      console.error('    Check MONGODB_URI in backend/.env and that your IP');
      console.error('    is allowed in MongoDB Atlas > Network Access.');
    }
    console.error('======================================================\n');
    process.exit(1);
  }
};

/**
 * Ctrl+C, or the host stopping the server (SIGTERM): no new requests, the email being sent is finished
 * (the rest stay queued in MongoDB), then the database connection is closed. Forced after 10 seconds.
 */
const stopGracefully = (server, stopEmails) => {
  let stopping = false;
  const stop = async (signal) => {
    if (stopping) return;
    stopping = true;
    console.log(`\n${signal}: stopping…`);
    setTimeout(() => process.exit(1), 10_000).unref();
    server.close();
    server.closeAllConnections?.();
    await stopEmails();
    await mongoose.disconnect();
    // Error reports still queued (docs/MONITORING.md).
    await flushMonitoring();
    process.exit(0);
  };
  process.once('SIGINT', () => void stop('SIGINT'));
  process.once('SIGTERM', () => void stop('SIGTERM'));
};

start();
