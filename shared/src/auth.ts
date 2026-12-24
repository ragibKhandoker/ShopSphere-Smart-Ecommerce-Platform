// /api/v1/auth: sign-up, sign-in, sessions, forgot password.
import type { ApiOk, ApiResponse, IsoDate } from './common.ts';
import type { Coupon } from './coupon.ts';
import type { PolicyVersionRef } from './legal.ts';
import type { BusinessType, User } from './user.ts';

export type AccountType = 'buyer' | 'seller';

// ---------- Sign-up ----------

/** POST /auth/register */
export interface RegisterRequest {
  name: string;
  email: string;
  password: string;
  confirmPassword: string;
  phone?: string;
  accountType: AccountType;
  /** Seller accounts only. */
  shopName?: string;
  businessType?: BusinessType;
  /** From GET /referrals/validate/:code, when a friend's link was opened. One that isn't valid is ignored. */
  referralToken?: string;
  /** The published policies the person agreed to by ticking the box. Left out when none is published. */
  acceptedPolicies?: PolicyVersionRef[];
}

/** The emailed code that is waiting to be entered. Times are seconds from when the reply arrived. */
export interface EmailCodeInfo {
  email: string;
  codeLength: number;
  expiresIn: number;
  resendIn: number;
  maxAttempts: number;
}

export interface VerificationInfo extends EmailCodeInfo {
  /** Secret for this sign-up session; sent back with the code. */
  ticket: string;
}

/** Sent with EMAIL_NOT_VERIFIED when someone signs in before entering their sign-up code. */
export interface PendingVerification extends VerificationInfo {
  name: string;
  role: 'customer' | 'seller';
}

/** POST /auth/register (202) and /auth/resend-otp. The account doesn't exist until the code is entered. */
export type RegisterResponse = ApiOk<{ message: string; verification: VerificationInfo }>;

/** POST /auth/verify-otp */
export interface VerifyEmailRequest {
  email: string;
  ticket: string;
  otp: string;
}

/** POST /auth/resend-otp */
export type ResendCodeRequest = Pick<VerifyEmailRequest, 'email' | 'ticket'>;

// ---------- Sign-in ----------

/** POST /auth/login */
export interface LoginRequest {
  email: string;
  password: string;
  /** false: signed out when the browser closes. */
  remember?: boolean;
  /** The option chosen on the form: any other kind of account is refused (WRONG_ACCOUNT_TYPE, NOT_ADMIN). */
  loginAs?: 'customer' | 'seller' | 'admin';
}

/** POST /auth/google */
export interface GoogleLoginRequest {
  /** The ID token from Google Identity Services. */
  credential: string;
  /** As for sign-up by email. Only counts when this makes a new account. */
  referralToken?: string;
  /** The option chosen on the form: any other kind of account is refused (WRONG_ACCOUNT_TYPE). Admins have no Google button. */
  loginAs?: 'customer' | 'seller';
  /** With loginAs 'seller': the shop to open when there is no account yet. Without it such a sign-in is refused (SELLER_DETAILS_REQUIRED). */
  seller?: GoogleSellerDetails;
}

/** What Google can't tell us about a new seller. */
export interface GoogleSellerDetails {
  shopName: string;
  phone: string;
  businessType?: BusinessType;
  /** As for sign-up by email. */
  acceptedPolicies?: PolicyVersionRef[];
}

interface SignedIn {
  accessToken: string;
  user: User;
}

/** A successful sign-in. The refresh token is only ever in the httpOnly cookie. */
export type SignedInResponse = ApiResponse<SignedIn>;

/** The emailed code that is needed to finish signing in, or to turn two-step sign-in on. */
export interface TwoFactorChallengeInfo extends EmailCodeInfo {
  /** Secret for this attempt; sent back with the code. It opens nothing by itself. */
  challengeToken: string;
}

/**
 * The password (or Google) was right, but the account uses two-step sign-in (202): nobody is signed in
 * until the code goes to POST /auth/two-factor/verify. `email` is partly hidden.
 */
export type TwoFactorRequiredResponse = ApiResponse<{ twoFactorRequired: true; challenge: TwoFactorChallengeInfo }>;

export type LoginResponse = SignedInResponse | TwoFactorRequiredResponse;

interface NewMember {
  /** null: no offer right now, or not a new account. */
  welcomeCoupon: Coupon | null;
  /** For joining through a friend's link. null: they didn't, or it is still being prepared. */
  referralCoupon: Coupon | null;
}

// The extras are sent twice, at the top and in `data`, as older clients read either.
/** POST /auth/verify-otp (201) */
export type VerifyEmailResponse = ApiResponse<SignedIn & NewMember> & NewMember;

/** POST /auth/google */
export type GoogleLoginResponse =
  | (ApiResponse<SignedIn & NewMember & { isNewUser: boolean }> & NewMember & { isNewUser: boolean })
  | TwoFactorRequiredResponse;

/** GET /auth/me */
export type CurrentUserResponse = ApiOk<{ user: User }>;

// ---------- Two-step sign-in ----------

/** POST /auth/two-factor/verify (answers SignedInResponse) and /auth/two-factor/enable/verify (TwoFactorChangedResponse) */
export interface VerifyTwoFactorRequest {
  challengeToken: string;
  code: string;
}

/** POST /auth/two-factor/resend */
export type ResendTwoFactorRequest = Pick<VerifyTwoFactorRequest, 'challengeToken'>;

/** PATCH /auth/two-factor/enable and /auth/two-factor/disable */
export interface TwoFactorPasswordRequest {
  currentPassword: string;
}

/** PATCH /auth/two-factor/enable and POST /auth/two-factor/resend: a code is on its way. */
export type TwoFactorCodeResponse = ApiResponse<{ challenge: TwoFactorChallengeInfo }>;

/** Two-step sign-in was turned on or off: the user as saved. */
export type TwoFactorChangedResponse = ApiOk<{ message: string; user: User }>;

// ---------- Sessions ----------

/** POST /auth/refresh */
export type RefreshResponse = ApiResponse<{ accessToken: string }>;

/** POST /auth/logout-all */
export type LogoutAllResponse = ApiResponse<{ sessionsRevoked: number }>;

export interface DeviceInfo {
  browser: string;
  os: string;
  type: 'desktop' | 'mobile' | 'tablet';
}

/** A device the user is signed in on. */
export interface SignInSession {
  id: string;
  device: DeviceInfo;
  /** The main version ("126"), or '' when unknown. */
  browserVersion: string;
  ip: string;
  /** "Dhaka, Bangladesh", roughly. '' when unknown. */
  location: string;
  signedInAt: IsoDate;
  lastActiveAt: IsoDate;
  expiresAt: IsoDate;
  /** The session of this browser. */
  current: boolean;
}

/** GET /auth/sessions: the active ones only, not those that were signed out or expired. */
export type SessionsResponse = ApiResponse<{ sessions: SignInSession[] }>;

/** DELETE /auth/sessions/:id */
export type RevokeSessionResponse = ApiResponse<{ current: boolean }> & { message: string };

/** POST /auth/sessions/revoke-others */
export type RevokeOtherSessionsResponse = LogoutAllResponse & { message: string };

// ---------- Recognised devices ----------

/** A browser that has signed in to the account. The secret it is recognised by is only in an httpOnly cookie. */
export interface RecognizedDevice {
  id: string;
  device: DeviceInfo;
  /** The main version ("126"), or '' when unknown. */
  browserVersion: string;
  ip: string;
  /** "Dhaka, Bangladesh", roughly. '' when unknown. */
  location: string;
  firstSeenAt: IsoDate;
  lastSeenAt: IsoDate;
  /** revoked: the next sign-in from it counts as a new device. */
  status: 'trusted' | 'revoked';
  /** It has a live session. */
  signedIn: boolean;
  /** This browser. */
  current: boolean;
}

export interface DeviceDetails extends RecognizedDevice {
  sessions: SignInSession[];
}

/** GET /auth/devices */
export type DevicesResponse = ApiResponse<{ devices: RecognizedDevice[] }>;

/** GET /auth/devices/:deviceId */
export type DeviceResponse = ApiResponse<{ device: DeviceDetails }>;

/** POST /auth/devices/:deviceId/sign-out and /revoke, DELETE /auth/devices/:deviceId. `current`: you are signed out too. */
export type DeviceChangedResponse = ApiResponse<{ current: boolean }> & { message: string };

/** POST /auth/devices/revoke-all */
export type RevokeDevicesResponse = ApiResponse<{ devicesRevoked: number; sessionsRevoked: number }> & { message: string };

// ---------- Forgot password ----------

/** POST /auth/forgot-password */
export interface ForgotPasswordRequest {
  email: string;
}

/** The same whether or not the email has an account. */
export type ForgotPasswordResponse = ApiOk<{ message: string; verification: EmailCodeInfo }>;

/** POST /auth/verify-reset-code */
export interface VerifyResetCodeRequest {
  email: string;
  code: string;
}

/** A one-time token, valid for `expiresIn` seconds. */
export type VerifyResetCodeResponse = ApiResponse<{ resetToken: string; expiresIn: number }>;

/** POST /auth/reset-password */
export interface ResetPasswordRequest {
  resetToken: string;
  newPassword: string;
  confirmPassword: string;
}
