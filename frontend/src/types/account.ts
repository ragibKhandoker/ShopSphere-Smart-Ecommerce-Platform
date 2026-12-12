// Shapes of the My Account data returned by /api/users (see backend userController.ts).
import type { Coupon } from './coupon.ts';

export interface User {
  id: string;
  name: string;
  email: string;
  phone: string;
  /** Photo URL: an uploaded photo (/api/users/:id/photo?v=…), a Google photo, or '' for none. */
  avatar: string;
  /** YYYY-MM-DD, or '' when not given. */
  dateOfBirth: string;
  role: 'customer' | 'seller' | 'admin';
  /** The email was confirmed with a sign-up code or by Google. */
  emailVerified: boolean;
  /** Shop details and review status: only on seller accounts, otherwise null. */
  seller: SellerInfo | null;
  createdAt: string;
}

export type SellerStatus = 'pending' | 'approved' | 'rejected';
export type BusinessType = 'individual' | 'company';

export interface SellerInfo {
  shopName: string;
  slug: string;
  businessType: BusinessType;
  description: string;
  status: SellerStatus;
  /** Why the application was rejected (empty otherwise). */
  statusReason: string;
  appliedAt: string;
  reviewedAt: string | null;
}

export type AccountType = 'buyer' | 'seller';
/** The options on the sign-in form. Admin accounts can't be registered, only signed in to. */
export type SignInType = AccountType | 'admin';

export interface RegisterInput {
  name: string;
  email: string;
  password: string;
  confirmPassword: string;
  phone?: string;
  accountType: AccountType;
  /** Seller accounts only. */
  shopName?: string;
  businessType?: BusinessType;
}

/**
 * Returned by register / resend-otp (and by a sign-in before the email was verified):
 * what the code page needs. Times are seconds from when the reply arrived.
 */
export interface VerificationInfo {
  email: string;
  /** Secret for this sign-up session; sent back with the code. */
  ticket: string;
  codeLength: number;
  expiresIn: number;
  resendIn: number;
  maxAttempts: number;
}

/** The sign-up waiting for its code, kept in sessionStorage so a refresh doesn't lose it. */
export interface PendingSignup {
  email: string;
  ticket: string;
  name: string;
  accountType: AccountType;
  shopName?: string;
  /** Epoch ms, in this browser's clock. */
  expiresAt: number;
  resendAt: number;
  maxAttempts: number;
}

export interface ProfileInput {
  name: string;
  email: string;
  phone: string;
  dateOfBirth: string;
}

export type ProfileFieldKey = 'fullName' | 'email' | 'profilePicture' | 'phoneNumber' | 'dateOfBirth' | 'shippingAddress';

export interface ProfileFieldState {
  key: ProfileFieldKey;
  /** What it adds to the percentage. */
  weight: number;
  complete: boolean;
}

/** GET /api/users/profile/completion. What counts is decided in backend services/profileCompletion.ts. */
export interface ProfileCompletion {
  completionPercentage: number;
  completedFields: ProfileFieldKey[];
  incompleteFields: ProfileFieldKey[];
  isComplete: boolean;
  fields: ProfileFieldState[];
}

export type AddressType = 'home' | 'office' | 'other';

export interface AddressInput {
  fullName: string;
  phone: string;
  street: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  type: AddressType;
  isDefault: boolean;
}

export interface Address extends AddressInput {
  id: string;
  createdAt: string;
  updatedAt: string;
}

export interface PasswordInput {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}

/** Field name -> message, as sent by the backend validators. */
export type FieldErrors = Partial<Record<string, string>>;

/** What useAuth() returns (context/AuthContext.jsx). */
export interface AuthContextValue {
  user: User | null;
  isAuthenticated: boolean;
  initializing: boolean;
  /** Set when the session ended without the user signing out: shown on the login page. */
  sessionNotice: 'expired' | 'revoked' | null;
  clearSessionNotice: () => void;
  login: (data: { email: string; password: string; remember?: boolean; loginAs?: 'admin' }) => Promise<User>;
  /** Sends the form; the account exists only after verifyEmail(). */
  register: (data: RegisterInput) => Promise<{ message: string; verification: VerificationInfo }>;
  /** Checks the emailed code, creates the account and signs in. */
  verifyEmail: (data: { email: string; ticket: string; otp: string }) => Promise<{ user: User; welcomeCoupon: Coupon | null }>;
  resendCode: (data: { email: string; ticket: string }) => Promise<{ message: string; verification: VerificationInfo }>;
  loginWithGoogle: (credential: string) => Promise<{ user: User; isNewUser: boolean; welcomeCoupon: Coupon | null }>;
  /** A new customer's coupon, until they close the dialog that shows it. */
  welcomeCoupon: Coupon | null;
  dismissWelcomeCoupon: () => void;
  /** Signs this device out (revokes its session on the server). */
  logout: () => Promise<void>;
  /** Signs every device out, this one included. Throws if the server refuses. */
  logoutAll: () => Promise<void>;
  /** Replace the signed-in user's details, e.g. after editing the profile. */
  updateUser: (user: User) => void;
}

/** A device the user is signed in on (GET /api/auth/sessions). Dates are ISO strings. */
export interface SignInSession {
  id: string;
  device: { browser: string; os: string; type: 'desktop' | 'mobile' | 'tablet' };
  ip: string;
  signedInAt: string;
  lastActiveAt: string;
  expiresAt: string;
  /** The session of this browser. */
  current: boolean;
}

/** What POST /api/auth/forgot-password returns about the code it (maybe) sent. Times in seconds. */
export interface ResetCodeInfo {
  email: string;
  codeLength: number;
  expiresIn: number;
  resendIn: number;
  maxAttempts: number;
}

/** The password reset waiting for its code (sessionStorage: email and timings only, never a code or token). */
export interface PendingReset {
  email: string;
  /** Epoch ms on this browser's clock. */
  expiresAt: number;
  resendAt: number;
  maxAttempts: number;
}
