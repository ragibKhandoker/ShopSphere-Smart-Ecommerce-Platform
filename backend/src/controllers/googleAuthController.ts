import type { GoogleLoginResponse, PolicyVersionRef } from '@shopsphere/shared';
import type { Request } from 'express';
import { OAuth2Client } from 'google-auth-library';
import { validated } from '../middleware/validateMiddleware.ts';
import PendingRegistration from '../models/PendingRegistration.ts';
import User from '../models/User.js';
import { sendSecurityAlert, tellAdminsSellerApplied } from '../services/accountNotifications.ts';
import { audit } from '../services/auditLog.ts';
import { couponView, type CouponDoc } from '../services/coupons.ts';
import { checkSignUpAcceptance, recordAcceptances } from '../services/legal/acceptance.ts';
import { joinReferral } from '../services/referralRewards.ts';
import { referredFields, referrerFor } from '../services/referrals.ts';
import { shopTaken } from '../services/stores.ts';
import { welcomeNewMember } from '../services/welcome.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import { googleLoginRequest } from '../validators/authValidator.ts';
import { shopNameTaken } from './authController.ts';
import { openSession, signedInBody } from './sessionController.ts';
import { askForCode } from './twoFactorController.ts';
import { refusePendingDeletion } from './accountClosureController.ts';

let client: OAuth2Client | undefined;
const getClient = () => (client ??= new OAuth2Client());

// Google names can hold anything; keep them within the rules the User model enforces.
const cleanName = (name: string | undefined, email: string) => {
  const cleaned = (name || '').replace(/[<>{}$]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60).trim();
  if (cleaned.length >= 2) return cleaned;
  const fromEmail = email.split('@')[0].replace(/[^a-zA-Z0-9 ._-]/g, '').slice(0, 60);
  return fromEmail.length >= 2 ? fromEmail : 'ShopSphere Shopper';
};

// POST /api/v1/auth/google   body: { credential, referralToken?, loginAs?, seller? }   (the ID token from Google Identity Services)
// Signs in the Google account's user, linking it to an existing account with the same
// email, or creates a new account: a customer, or with loginAs 'seller' and the shop's details a seller whose shop
// waits for approval, as after sign-up by email.
export const googleAuth = async (req: Request, res: Reply<GoogleLoginResponse>) => {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) {
    return fail(res, 503, 'GOOGLE_UNAVAILABLE', 'Google sign-in is not available right now');
  }

  const { credential, referralToken, loginAs, seller } = validated(req, googleLoginRequest).body;

  let payload;
  try {
    // Checks the signature, expiry, issuer and that the token was issued for our app.
    const ticket = await getClient().verifyIdToken({ idToken: credential, audience: clientId });
    payload = ticket.getPayload();
  } catch {
    audit(req, { action: 'auth.login_failed', category: 'authentication', status: 'FAILED', description: 'Google sign-in failed: the Google token was not accepted', metadata: { reason: 'google_token_invalid', method: 'google' } }, { throttleKey: String(req.ip), throttleMs: 60_000 });
    return fail(res, 401, 'GOOGLE_SIGN_IN_FAILED', 'Google sign-in failed. Please try again.');
  }

  if (!payload?.sub || !payload.email || !payload.email_verified) {
    return fail(res, 401, 'GOOGLE_SIGN_IN_FAILED', 'Your Google account email is not verified');
  }

  const email = payload.email.toLowerCase();
  let isNewUser = false;
  let coupon: CouponDoc | null = null;
  let referralCoupon: CouponDoc | null = null;
  let user = await User.findOne({ googleId: payload.sub });

  // An account only signs in under its own option (Buyer or Seller); admins use their password. Checked before
  // anything is linked. A blocked account is told that instead, below.
  type Account = NonNullable<typeof user>;
  const wrongType = (account: Account) => loginAs !== undefined && account.role !== loginAs && account.isActive !== false;
  const refuseType = (account: Account) => {
    const type = account.role === 'admin' ? 'Admin' : account.role === 'seller' ? 'Seller' : 'Buyer';
    audit(req, { action: 'auth.login_failed', category: 'authentication', status: 'FAILED', description: 'Google sign-in refused: another account type was chosen', actor: account, resourceType: 'user', resourceId: account._id, metadata: { reason: 'wrong_account_type', chosen: loginAs, role: account.role as string, method: 'google' } });
    return fail(res, 403, 'WRONG_ACCOUNT_TYPE', `This email is registered as ${type === 'Admin' ? 'an' : 'a'} ${type} account. Choose ${type} on the sign-in page${type === 'Admin' ? ' and use your email and password' : ''}.`);
  };

  if (!user) {
    user = await User.findOne({ email });
    if (user?.role === 'admin' && !user.isEmailVerified) {
      // Nobody has proved they own an admin's unverified address (e.g. ADMIN_EMAIL), so owning
      // that inbox must not open the store's admin account.
      return fail(res, 403, 'PASSWORD_REQUIRED', 'Please sign in to this account with its email and password.');
    }
    if (user && wrongType(user)) return refuseType(user);
    if (user) {
      // Same, Google-verified email: link Google to the existing account.
      user.googleId = payload.sub;
      if (!user.isEmailVerified) {
        user.isEmailVerified = true;
        user.emailVerifiedAt = new Date();
      }
      if (!user.avatar && payload.picture) user.avatar = payload.picture;
      await user.save();
      audit(req, { action: 'auth.google_linked', category: 'security', description: 'Google sign-in linked to the account', actor: user, resourceType: 'user', resourceId: user._id });
      await sendSecurityAlert(user, 'google_linked');
    } else {
      // Never an admin: a public sign-up is a customer, or a seller waiting for approval.
      const role = loginAs === 'seller' ? 'seller' : 'customer';
      const now = new Date();
      let policies: PolicyVersionRef[] = [];
      if (role === 'seller') {
        if (!seller) {
          return fail(res, 422, 'SELLER_DETAILS_REQUIRED', `${email} doesn’t have a seller account yet. Add your shop details to open one.`);
        }
        if (await shopTaken(seller.shop.slug)) return shopNameTaken(res);
        const accepted = await checkSignUpAcceptance('seller', seller.acceptedPolicies);
        if (!accepted) {
          const message = 'Please read and accept the current version of our policies';
          return fail(res, 400, 'POLICY_NOT_ACCEPTED', message, { errors: { terms: message } });
        }
        policies = accepted;
      }
      const account = new User({
        name: cleanName(payload.name, email),
        email,
        googleId: payload.sub,
        avatar: payload.picture || '',
        role,
        isEmailVerified: true,
        emailVerifiedAt: now,
        welcomePending: true,
        ...(await referredFields(await referrerFor(referralToken, email))),
        ...(role === 'seller' && seller && { phone: seller.phone, seller: { ...seller.shop, nameKey: seller.shop.slug, status: 'pending', appliedAt: now } }),
      });
      try {
        await account.save();
      } catch (err) {
        // Taken in the moment since it was checked.
        const e = err as { code?: number; keyPattern?: Record<string, unknown> };
        if (e.code !== 11000) throw err;
        return e.keyPattern?.['seller.slug'] || e.keyPattern?.['seller.nameKey']
          ? shopNameTaken(res)
          : fail(res, 409, 'ACCOUNT_EXISTS', 'An account with this email already exists. Please sign in.');
      }
      user = account;
      isNewUser = true;
      try {
        await recordAcceptances(user._id, policies, 'registration', now);
      } catch (err) {
        // The account exists: they are asked again after signing in rather than being marked as having agreed.
        console.error('[sign-up] policy acceptance not saved:', (err as Error).message);
      }
      audit(req, { action: 'user.registered', category: 'user', description: role === 'seller' ? 'Seller account created with Google, waiting for approval' : 'Account created with Google', actor: user, resourceType: 'user', resourceId: user._id, metadata: { method: 'google', role } });
      if (role === 'seller' && seller) {
        const { shopName } = seller.shop;
        audit(req, { action: 'seller.applied', category: 'business', description: 'Applied to sell on ShopSphere', actor: user, resourceType: 'seller', resourceId: user._id, metadata: { shopName } });
        void tellAdminsSellerApplied(user._id, shopName);
      }
      // An unfinished email sign-up for this address is no longer needed.
      await PendingRegistration.deleteOne({ email });
      coupon = await welcomeNewMember(user);
      referralCoupon = await joinReferral(user, req.ip);
    }
  }

  if (user.isActive === false) {
    audit(req, { action: 'auth.login_failed', category: 'authentication', status: 'FAILED', description: 'Google sign-in refused: the account is blocked', actor: user, resourceType: 'user', resourceId: user._id, metadata: { reason: 'account_disabled', method: 'google' } });
    return fail(res, 403, 'ACCOUNT_DISABLED', 'This account has been blocked. Please contact support.');
  }

  if (wrongType(user)) return refuseType(user);

  if (user.twoFactorEnabled) return askForCode(res, user);

  if (user.deletionScheduledAt) return refusePendingDeletion(res, user);

  const accessToken = await openSession(req, res, user, { newAccount: isNewUser, method: 'google' });
  res
    .status(isNewUser ? 201 : 200)
    .json(signedInBody(isNewUser ? 'Registration successful' : 'Login successful', accessToken, user, { isNewUser, welcomeCoupon: coupon && couponView(coupon), referralCoupon: referralCoupon && couponView(referralCoupon) }));
};
