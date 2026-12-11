import 'dotenv/config';
import app from './src/app.js';
import connectDB from './src/config/db.js';
import { verifyMailer } from './src/config/mailer.ts';
import seedIfEmpty from './src/seed/seedIfEmpty.js';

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

    const conn = await connectDB();

    if (process.env.AUTO_SEED !== 'false') {
      const seeded = await seedIfEmpty();
      if (seeded.length) console.log(`🌱 Empty database: added demo ${seeded.join(', ')}`);
    }

    app.listen(PORT, () => {
      console.log('\n======================================================');
      console.log(' 🛒 ShopSphere Backend is running!');
      console.log(` ➜  Local URL:   http://localhost:${PORT}`);
      console.log(` ➜  API:         http://localhost:${PORT}/api`);
      console.log(` ➜  Database:    ✅ MongoDB Atlas (${conn.connection.name})`);
      console.log('======================================================\n');
      // Sign-up codes go out by email: say right away if SMTP isn't usable.
      verifyMailer();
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
