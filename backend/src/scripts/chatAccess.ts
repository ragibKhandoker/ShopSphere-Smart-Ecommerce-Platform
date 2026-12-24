// Gives an admin access to flagged chats, or takes it away (docs/FLAGGED_CHATS.md).
//   npm run chat-access -- someone@example.com super|security|compliance|support|none
import 'dotenv/config';
import type { ChatAccessLevel } from '@shopsphere/shared';
import mongoose from 'mongoose';
import connectDB from '../config/db.js';
import User from '../models/User.js';
import { CHAT_ACCESS_LEVELS } from '../services/chatFlags/access.ts';
import { SYSTEM_ACTOR } from '../services/chatFlags/accessLog.ts';
import { setChatAccess } from '../services/chatFlags/administration.ts';

const [email = '', level = ''] = process.argv.slice(2).map((a) => a.trim().toLowerCase());

if (!email || (level !== 'none' && !(CHAT_ACCESS_LEVELS as string[]).includes(level))) {
  console.error(`Usage: npm run chat-access -- <email> <${[...CHAT_ACCESS_LEVELS, 'none'].join('|')}>`);
  process.exit(1);
}

try {
  await connectDB();
  const admin = await User.findOne({ email, role: 'admin' }).select('_id').lean<{ _id: unknown }>();
  if (!admin) throw new Error(`No admin account found with the email ${email}`);
  await setChatAccess({ ...SYSTEM_ACTOR, relatedAction: 'npm run chat-access' }, String(admin._id), level === 'none' ? null : (level as ChatAccessLevel));
  console.log(level === 'none' ? `${email} has no access to flagged chats any more.` : `${email} now has ${level} access to flagged chats.`);
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
