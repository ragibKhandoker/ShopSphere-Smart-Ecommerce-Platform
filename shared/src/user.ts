// /api/v1/users: the signed-in user's profile, photo, addresses and password.
import type { EmailCodeInfo } from './auth.ts';
import type { ApiOk, IsoDate } from './common.ts';
import type { SetupTask } from './onboarding.ts';

export type UserRole = 'customer' | 'seller' | 'admin';
export type SellerStatus = 'pending' | 'approved' | 'rejected';
export type BusinessType = 'individual' | 'company';

export interface SellerInfo {
  shopName: string;
  slug: string;
  businessType: BusinessType;
  description: string;
  /** Photo URLs, '' for none. */
  logo: string;
  banner: string;
  /** Slug of the category it mainly sells, '' for none. */
  category: string;
  /** Shown to everyone on the store page, '' when not given. */
  location: string;
  contactEmail: string;
  contactPhone: string;
  status: SellerStatus;
  /** Why the application was rejected (empty otherwise). */
  statusReason: string;
  appliedAt: IsoDate;
  reviewedAt: IsoDate | null;
}

export interface User {
  id: string;
  name: string;
  email: string;
  phone: string;
  /** Photo URL: an uploaded photo (/api/users/:id/photo?v=…), a Google photo, or '' for none. */
  avatar: string;
  /** YYYY-MM-DD, or '' when not given. */
  dateOfBirth: string;
  role: UserRole;
  /** The email was confirmed with a sign-up code or by Google. */
  emailVerified: boolean;
  /** Signing in also takes a code from an email. */
  twoFactorEnabled: boolean;
  /** Shop details and review status: only on seller accounts, otherwise null. */
  seller: SellerInfo | null;
  createdAt: IsoDate;
}

// ---------- Profile ----------

/** GET /users/profile */
export type ProfileResponse = ApiOk<{
  user: User;
  /** False for Google accounts that have never set a password. */
  hasPassword: boolean;
}>;

/** PUT /users/profile */
export interface UpdateUserRequest {
  name: string;
  email: string;
  phone: string;
  /** YYYY-MM-DD; '' removes it; left out: unchanged. */
  dateOfBirth?: string;
}

/** Every change to the profile or its photo answers with the user as saved. */
export type UserResponse = ApiOk<{ message: string; user: User }>;

export type ProfileFieldKey = 'fullName' | 'email' | 'profilePicture' | 'phoneNumber' | 'shippingAddress' | 'notificationPreferences';

/** See SetupTask: `required`, `weight`, `complete` and how many points it would add now. */
export type ProfileFieldState = SetupTask<ProfileFieldKey>;

export interface ProfileCompletion {
  /** 100 when everything required is there, also without the optional fields. */
  completionPercentage: number;
  completedFields: ProfileFieldKey[];
  incompleteFields: ProfileFieldKey[];
  isComplete: boolean;
  fields: ProfileFieldState[];
}

/** GET /users/profile/completion */
export type ProfileCompletionResponse = ApiOk<ProfileCompletion>;

/** POST /users/profile/email/send-code */
export type SendEmailCodeResponse = ApiOk<{ message: string; verification: EmailCodeInfo }>;

/** POST /users/profile/email/verify */
export interface VerifyEmailCodeRequest {
  code: string;
}

// ---------- Addresses ----------

export type AddressType = 'home' | 'office' | 'other';

/** Where an order goes. */
export interface ShippingAddress {
  fullName: string;
  phone: string;
  street: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
}

/** POST /users/addresses and PUT /users/addresses/:id */
export interface SaveAddressRequest extends ShippingAddress {
  type: AddressType;
  isDefault: boolean;
}

export interface Address extends SaveAddressRequest {
  id: string;
  createdAt: IsoDate;
  updatedAt: IsoDate;
}

/** GET /users/addresses. Default address first, then newest first. */
export type AddressesResponse = ApiOk<{ addresses: Address[] }>;

/** DELETE /users/addresses/:id and PATCH /users/addresses/:id/default */
export type AddressesChangedResponse = ApiOk<{ message: string; addresses: Address[] }>;

export type SaveAddressResponse = ApiOk<{ message: string; address: Address; addresses: Address[] }>;

// ---------- Password ----------

/** PUT /users/change-password */
export interface ChangePasswordRequest {
  /** '' for accounts that have never set a password. */
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}

export type ChangePasswordResponse = ApiOk<{
  message: string;
  /** Other devices that were signed out. */
  signedOutSessions: number;
}>;
