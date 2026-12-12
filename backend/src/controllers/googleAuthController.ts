import type { Request, Response } from 'express';
import { OAuth2Client } from 'google-auth-library';
import PendingRegistration from '../models/PendingRegistration.ts';
import User from '../models/User.js';
import { sendSecurityAlert } from '../services/accountNotifications.ts';
import { couponView, type CouponDoc } from '../services/coupons.ts';
import { welcomeNewMember } from '../services/welcome.ts';
import { openSession, signedInBody } from './sessionController.ts';

let client: OAuth2Client | undefined;
const getClient = () => (client ??= new OAuth2Client());

// Google names can hold anything; keep them within the rules the User model enforces.
const cleanName = (name: string | undefined, email: string) => {
  const cleaned = (name || '').replace(/[<>{}$]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60).trim();
  if (cleaned.length >= 2) return cleaned;
  const fromEmail = email.split('@')[0].replace(/[^a-zA-Z0-9 ._-]/g, '').slice(0, 60);
  return fromEmail.length >= 2 ? fromEmail : 'ShopSphere Shopper';
};

// POST /api/auth/google   body: { credential }   (the ID token from Google Identity Services)
// Signs in the Google account's user, linking it to an existing account with the same
// email, or creates a new customer account.
export const googleAuth = async (req: Request, res: Response) => {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) {
    return res.status(503).json({ success: false, message: 'Google sign-in is not available right now' });
  }

  const credential = typeof req.body?.credential === 'string' ? req.body.credential : '';
  if (!credential) {
    return res.status(400).json({ success: false, message: 'Missing Google credential' });
  }

  let payload;
  try {
    // Checks the signature, expiry, issuer and that the token was issued for our app.
    const ticket = await getClient().verifyIdToken({ idToken: credential, audience: clientId });
    payload = ticket.getPayload();
  } catch {
    return res.status(401).json({ success: false, message: 'Google sign-in failed. Please try again.' });
  }

  if (!payload?.sub || !payload.email || !payload.email_verified) {
    return res.status(401).json({ success: false, message: 'Your Google account email is not verified' });
  }

  const email = payload.email.toLowerCase();
  let isNewUser = false;
  let coupon: CouponDoc | null = null;
  let user = await User.findOne({ googleId: payload.sub });

  if (!user) {
    user = await User.findOne({ email });
    if (user?.role === 'admin' && !user.isEmailVerified) {
      // Nobody has proved they own an admin's unverified address (e.g. ADMIN_EMAIL), so owning
      // that inbox must not open the store's admin account.
      return res.status(403).json({
        success: false,
        code: 'PASSWORD_REQUIRED',
        message: 'Please sign in to this account with its email and password.',
      });
    }
    if (user) {
      // Same, Google-verified email: link Google to the existing account.
      user.googleId = payload.sub;
      if (!user.isEmailVerified) {
        user.isEmailVerified = true;
        user.emailVerifiedAt = new Date();
      }
      if (!user.avatar && payload.picture) user.avatar = payload.picture;
      await user.save();
      await sendSecurityAlert(user, 'google_linked');
    } else {
      // Role is never taken from the request: every public sign-up is a customer.
      user = await User.create({
        name: cleanName(payload.name, email),
        email,
        googleId: payload.sub,
        avatar: payload.picture || '',
        role: 'customer',
        isEmailVerified: true,
        emailVerifiedAt: new Date(),
        welcomePending: true,
      });
      isNewUser = true;
      // An unfinished email sign-up for this address is no longer needed.
      await PendingRegistration.deleteOne({ email });
      coupon = await welcomeNewMember(user);
    }
  }

  if (user.isActive === false) {
    return res.status(403).json({
      success: false,
      code: 'ACCOUNT_DISABLED',
      message: 'This account has been deactivated. Please contact support.',
    });
  }

  const accessToken = await openSession(req, res, user);
  res
    .status(isNewUser ? 201 : 200)
    .json(signedInBody(isNewUser ? 'Registration successful' : 'Login successful', accessToken, user, { isNewUser, welcomeCoupon: coupon && couponView(coupon) }));
};
