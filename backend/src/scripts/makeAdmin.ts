// Gives an existing account the admin role (or takes it away), so it can manage orders.
//   npm run make-admin -- someone@example.com
//   npm run make-admin -- someone@example.com --revoke
import 'dotenv/config';
import mongoose from 'mongoose';
import connectDB from '../config/db.js';
import User from '../models/User.js';

const args = process.argv.slice(2);
const email = (args.find((a) => !a.startsWith('--')) || '').trim().toLowerCase();
const role = args.includes('--revoke') ? 'customer' : 'admin';

if (!email) {
  console.error('Usage: npm run make-admin -- <email> [--revoke]');
  process.exit(1);
}

try {
  await connectDB();
  const user = await User.findOneAndUpdate({ email }, { role, ...(role !== 'admin' && { chatAccess: null }) }, { returnDocument: 'after' });
  if (!user) {
    console.error(`No account found with the email ${email}`);
    process.exitCode = 1;
  } else {
    console.log(`${user.email} is now ${role === 'admin' ? 'an admin' : 'a customer'}.`);
  }
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
