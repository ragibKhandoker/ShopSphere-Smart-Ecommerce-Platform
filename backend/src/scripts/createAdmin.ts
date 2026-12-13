// Creates the admin account from ADMIN_EMAIL / ADMIN_PASSWORD in backend/.env.
// (The server also does this on startup.)
//   npm run create-admin
//   npm run create-admin -- --reset-password   (forgot it: sets the password from .env again and turns
//                                              two-step sign-in off; also ends a sign-in pause)
import 'dotenv/config';
import mongoose from 'mongoose';
import connectDB from '../config/db.js';
import { ensureAdminAccount } from '../services/adminAccount.ts';

try {
  await connectDB();
  const result = await ensureAdminAccount({ resetPassword: process.argv.includes('--reset-password') });
  switch (result.status) {
    case 'created':
      console.log(`Admin account created: ${result.email}`);
      break;
    case 'exists':
      console.log(`Admin account already exists: ${result.email} (password unchanged; use --reset-password to set it again)`);
      break;
    case 'password-reset':
      console.log(`Password set again for ${result.email}; every device was signed out and two-step sign-in is off.`);
      break;
    case 'not-admin':
      console.error(`${result.email} is already a customer or seller account. To promote it: npm run make-admin -- ${result.email}`);
      process.exitCode = 1;
      break;
    case 'invalid':
      console.error(result.reason);
      process.exitCode = 1;
      break;
    case 'not-configured':
      console.error('Set ADMIN_EMAIL and ADMIN_PASSWORD in backend/.env first.');
      process.exitCode = 1;
  }
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
