// Account types. The API's own come from the contract (shared/src/user.ts and auth.ts); the rest are this app's.
import type {
  AccountType,
  Coupon,
  GoogleLoginRequest,
  LoginRequest,
  RegisterRequest,
  ResendCodeRequest,
  TwoFactorChallengeInfo,
  UpdateUserRequest,
  User,
  VerificationInfo,
  VerifyEmailRequest,
  VerifyTwoFactorRequest,
} from '@shopsphere/shared';

export type {
  AccountType,
  Address,
  AddressType,
  BusinessType,
  ChangePasswordRequest as PasswordInput,
  DeviceDetails,
  EmailCodeInfo as ResetCodeInfo,
  ProfileCompletion,
  ProfileFieldKey,
  ProfileFieldState,
  RecognizedDevice,
  RegisterRequest as RegisterInput,
  SaveAddressRequest as AddressInput,
  SellerInfo,
  SellerStatus,
  SignInSession,
  User,
  VerificationInfo,
} from '@shopsphere/shared';

/** The profile form: it always sends every field. */
export type ProfileInput = Required<UpdateUserRequest>;

/** The options on the sign-in form. Admin accounts can't be registered, only signed in to. */
export type SignInType = AccountType | 'admin';

/** Field name -> message: the form's own checks, and the API's ValidationErrors. */
export type FieldErrors = Partial<Record<string, string>>;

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

/** The code of two-step sign-in that was emailed. Epoch ms, in this browser's clock. */
export interface TwoFactorCode {
  challengeToken: string;
  /** Partly hidden. */
  email: string;
  codeLength: number;
  expiresAt: number;
  resendAt: number;
}

/** The sign-in waiting for its code (sessionStorage). */
export interface PendingTwoFactor extends TwoFactorCode {
  /** The option chosen on the sign-in form. */
  signInType: SignInType;
}

/** Signed in, or a code is still needed (two-step sign-in): then nobody is signed in yet. */
export type SignInResult<T = object> = (T & { user: User; challenge?: undefined }) | { challenge: TwoFactorChallengeInfo; user?: undefined };

/** What useAuth() returns (context/AuthContext.jsx). */
export interface AuthContextValue {
  user: User | null;
  isAuthenticated: boolean;
  initializing: boolean;
  /** Set when the session ended without the user signing out: shown on the login page. */
  sessionNotice: 'expired' | 'revoked' | null;
  clearSessionNotice: () => void;
  login: (data: LoginRequest) => Promise<SignInResult>;
  /** Finishes a sign-in that asked for a code. */
  verifyTwoFactor: (data: VerifyTwoFactorRequest) => Promise<User>;
  /** Sends the form; the account exists only after verifyEmail(). */
  register: (data: RegisterRequest) => Promise<{ message: string; verification: VerificationInfo }>;
  /** Checks the emailed code, creates the account and signs in. */
  verifyEmail: (data: VerifyEmailRequest) => Promise<{ user: User; welcomeCoupon: Coupon | null; referralCoupon: Coupon | null }>;
  resendCode: (data: ResendCodeRequest) => Promise<{ message: string; verification: VerificationInfo }>;
  /** As a buyer unless `loginAs` says otherwise. `seller`: the shop to open if there is no account yet. */
  loginWithGoogle: (credential: string, as?: Pick<GoogleLoginRequest, 'loginAs' | 'seller'>) => Promise<SignInResult<{ isNewUser: boolean; welcomeCoupon: Coupon | null; referralCoupon: Coupon | null }>>;
  /** A new customer's coupon, until they close the dialog that shows it. */
  welcomeCoupon: Coupon | null;
  /** Their coupon for joining through a friend's link, shown in the same dialog. */
  referralCoupon: Coupon | null;
  dismissWelcomeCoupon: () => void;
  /** Signs this device out (revokes its session on the server). */
  logout: () => Promise<void>;
  /** Signs every device out, this one included. Throws if the server refuses. */
  logoutAll: () => Promise<void>;
  /** Replace the signed-in user's details, e.g. after editing the profile. */
  updateUser: (user: User) => void;
}

/** The password reset waiting for its code (sessionStorage: email and timings only, never a code or token). */
export interface PendingReset {
  email: string;
  /** Epoch ms on this browser's clock. */
  expiresAt: number;
  resendAt: number;
  maxAttempts: number;
}
