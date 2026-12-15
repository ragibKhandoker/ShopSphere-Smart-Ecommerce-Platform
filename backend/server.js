import 'dotenv/config';
import http from 'node:http';
import app from './src/app.js';
import connectDB from './src/config/db.js';
import { isCloudinaryConfigured } from './src/config/cloudinary.ts';
import { verifyMailer } from './src/config/mailer.ts';
import { attachRealtime } from './src/config/socket.ts';
import { uploadConfig } from './src/config/uploadConfig.ts';
import seedIfEmpty from './src/seed/seedIfEmpty.js';
import { linkProductsToCategories } from './src/services/categoryTree.ts';
import { startEmailWorker } from './src/services/emailService.ts';
import { addMissingFulfillments } from './src/services/fulfillments.ts';
import { finishRestocks } from './src/services/inventory.ts';
import { queueMissedOrderEmails } from './src/services/orderNotifications.ts';
import { resumeWelcomes } from './src/services/welcome.ts';
import { ensureAdminAccount } from './src/services/adminAccount.ts';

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

    if (process.env.AUTO_SEED !== 'false') {
      const seeded = await seedIfEmpty();
      if (seeded.length) console.log(`🌱 Empty database: added demo ${seeded.join(', ')}`);
    }

    // Products from before categories had ids: link them to their category (by its slug).
    const linked = await linkProductsToCategories();
    if (linked) console.log(`🔗 Linked ${linked} products to their categories`);

    // Orders from before each seller had their own part: add the parts. Nothing else about them changes.
    const prepared = await addMissingFulfillments();
    if (prepared) console.log(`🔗 Added seller packages to ${prepared} older orders`);

    // The admin account from ADMIN_EMAIL / ADMIN_PASSWORD, created on the first start.
    const admin = await ensureAdminAccount();
    if (admin.status === 'created') console.log(`👤 Admin account created: ${admin.email}`);
    if (admin.status === 'invalid') console.warn(` ⚠️  Admin account not created: ${admin.reason}.`);
    if (admin.status === 'not-admin') {
      console.warn(` ⚠️  ADMIN_EMAIL belongs to a customer or seller account. To promote it: npm run make-admin -- ${admin.email}`);
    }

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
      console.log('======================================================\n');
      // Sign-up codes go out by email: say right away if SMTP isn't usable.
      verifyMailer();
      // Retries failed emails and sends the ones a restart left waiting. Also puts back in stock what a
      // cancellation couldn't, if the server stopped halfway.
      startEmailWorker(() => Promise.all([queueMissedOrderEmails(), resumeWelcomes(), finishRestocks()]));
    });
  } catch (err) {
    console.error('\n======================================================');
    console.error(' ❌ ShopSphere Backend failed to start!');
    console.error(` ➜  Reason: ${err.message}`);
    console.error('    Check MONGODB_URI in backend/.env and that your IP');
    console.error('    is allowed in MongoDB Atlas > Network Access.');
    console.error('======================================================\n');
    process.exit(1);
  }
};

start();
