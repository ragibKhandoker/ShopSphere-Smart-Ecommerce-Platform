import bcrypt from 'bcrypt';
import mongoose from 'mongoose';
import { encryptedFieldsPlugin } from './plugins/encryptedFields.ts';

const SALT_ROUNDS = 12;
export const USER_ROLES = ['customer', 'seller', 'admin'];
// A seller account starts "pending"; an admin approves it (or rejects it, with a reason)
// before its products can go on sale.
export const SELLER_STATUSES = ['pending', 'approved', 'rejected'];
export const BUSINESS_TYPES = ['individual', 'company'];
export const ADDRESS_TYPES = ['home', 'office', 'other'];
export const MAX_ADDRESSES = 10;

// A saved delivery address. Stored inside the user document, so it can only ever be
// read or changed through its owner's account. phone and street are stored encrypted (see the plugin below).
const addressSchema = new mongoose.Schema(
  {
    fullName: { type: String, required: true, trim: true, maxlength: 60 },
    phone: { type: String, required: true, trim: true },
    street: { type: String, required: true, trim: true, maxlength: 200 },
    city: { type: String, required: true, trim: true, maxlength: 60 },
    state: { type: String, required: true, trim: true, maxlength: 60 },
    postalCode: { type: String, required: true, trim: true, maxlength: 12 },
    country: { type: String, required: true, trim: true, maxlength: 60, default: 'Bangladesh' },
    type: { type: String, enum: ADDRESS_TYPES, default: 'home' },
    isDefault: { type: Boolean, default: false },
  },
  {
    timestamps: true,
    toJSON: {
      transform: (doc, ret) => {
        ret.id = ret._id.toString();
        delete ret._id;
        return ret;
      },
    },
  },
);

// A photo of the shop. The URL is public; provider and public_id are for deleting it.
const shopPhotoSchema = new mongoose.Schema(
  {
    secure_url: { type: String, required: true },
    public_id: { type: String, required: true },
    provider: { type: String, enum: ['cloudinary', 'local'], required: true },
  },
  { _id: false },
);

// Shop details, only on seller accounts. Customers see them at /store/<slug> once approved (services/stores.ts).
const sellerSchema = new mongoose.Schema(
  {
    shopName: { type: String, required: true, trim: true, minlength: 3, maxlength: 50 },
    // URL-friendly, unique version of the shop name (e.g. "gadget-house").
    slug: { type: String, required: true, lowercase: true, trim: true },
    // Addresses it had before: their links lead to the new one, and no other shop can take them.
    previousSlugs: { type: [String], default: undefined },
    // The name as a slug, so no two shops share a name. Missing on shops from before the address could be
    // chosen: theirs is the slug itself.
    nameKey: { type: String },
    logo: { type: shopPhotoSchema, default: undefined },
    banner: { type: shopPhotoSchema, default: undefined },
    // Slug of a category.
    category: { type: String, trim: true, lowercase: true, default: '' },
    // Public contact details, apart from the account's own email and phone.
    location: { type: String, trim: true, maxlength: 120, default: '' },
    contactEmail: { type: String, trim: true, lowercase: true, maxlength: 254, default: '' },
    contactPhone: { type: String, trim: true, default: '' },
    businessType: { type: String, enum: BUSINESS_TYPES, default: 'individual' },
    description: { type: String, trim: true, maxlength: 500, default: '' },
    status: { type: String, enum: SELLER_STATUSES, default: 'pending' },
    // Why the application was rejected, shown to the seller.
    statusReason: { type: String, trim: true, maxlength: 300, default: '' },
    appliedAt: { type: Date, default: Date.now },
    reviewedAt: { type: Date },
    // The shop's own platform commission in %, set by an admin. Missing or null: the platform's rate
    // (services/commission.ts). Only new orders are affected.
    commissionRate: { type: Number, min: 0, max: 50, default: undefined },
  },
  { _id: false },
);

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Full name is required'],
      trim: true,
      minlength: [2, 'Full name must be at least 2 characters'],
      maxlength: [60, 'Full name must be at most 60 characters'],
    },
    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/, 'Please enter a valid email address'],
    },
    password: {
      type: String,
      // Accounts created with Google have no password until the user sets one.
      required: [
        function () {
          return !this.googleId;
        },
        'Password is required',
      ],
      minlength: [8, 'Password must be at least 8 characters'],
      // Never loaded unless explicitly requested with .select('+password').
      select: false,
    },
    // Stored encrypted, like dateOfBirth and the addresses' phone and street (docs/DATA_ENCRYPTION_MIGRATION.md).
    phone: {
      type: String,
      trim: true,
      default: '',
    },
    // Keyed hash of the phone number's last 10 digits, so admins can find an account by its full number
    // (services/adminUsers.ts). Kept up to date by the encryption plugin; can't be turned back into the number.
    phoneLookup: {
      type: String,
      select: false,
    },
    role: {
      type: String,
      enum: USER_ROLES,
      default: 'customer',
    },
    // Admins only: what they may do with flagged chats (services/chatFlags/access.ts). null: nothing.
    chatAccess: {
      type: String,
      enum: ['super', 'security', 'compliance', 'support', null],
      default: null,
      select: false,
    },
    // Email sign-ups are created only after the emailed code is verified (see
    // PendingRegistration), and Google sign-ins come with an email Google has verified.
    // Accounts made before email verification existed don't have the field (treated as false).
    isEmailVerified: {
      type: Boolean,
      default: false,
    },
    emailVerifiedAt: {
      type: Date,
    },
    // A deactivated account can't sign in or use its token.
    isActive: {
      type: Boolean,
      default: true,
    },
    // Two-step sign-in: a code from an email is needed after the password (services/twoFactor.ts).
    // Accounts made before it existed don't have the fields, which counts as off.
    twoFactorEnabled: {
      type: Boolean,
      default: false,
    },
    twoFactorMethod: {
      type: String,
      enum: ['email', null],
      default: null,
    },
    twoFactorEnabledAt: {
      type: Date,
      default: null,
    },
    // Wrong passwords in a row, and the pause after too many (services/signInLock.ts).
    failedLoginAttempts: {
      type: Number,
      default: 0,
      min: 0,
      select: false,
    },
    lockedUntil: {
      type: Date,
      default: null,
      select: false,
    },
    lastFailedLoginAt: {
      type: Date,
      default: null,
      select: false,
    },
    // When a device was last revoked or removed (services/deviceService.ts).
    devicesRevokedAt: {
      type: Date,
      default: null,
      select: false,
    },
    // Google account id ("sub"), set when the user signs in with Google.
    googleId: {
      type: String,
      unique: true,
      sparse: true,
      select: false,
    },
    avatar: {
      type: String,
      default: '',
    },
    // The last successful sign-in (controllers/sessionController.ts). null: none recorded. Admins see it.
    lastLoginAt: {
      type: Date,
      default: null,
    },
    // Set while an admin has blocked the account (isActive false): when, by whom and why. Admins only.
    blockedAt: {
      type: Date,
      default: null,
      select: false,
    },
    blockedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      select: false,
    },
    blockReason: {
      type: String,
      maxlength: 300,
      default: '',
      select: false,
    },
    // When the account last closed its last tab of the site (chat presence, services/chat.ts). Only the people
    // it chats with see it.
    lastSeenAt: {
      type: Date,
      default: null,
    },
    // 'YYYY-MM-DD' or ''. Text, not a Date, so it is the same day in every time zone.
    // Optional, and only ever sent to the user themselves.
    dateOfBirth: {
      type: String,
      default: '',
    },
    // Only read: what somebody chose before there was a collection for it (models/NotificationPreference.ts).
    // It counts until they choose again (services/notificationPreferences.ts).
    notificationPreferences: {
      type: new mongoose.Schema({ priceDrop: Boolean, lowStock: Boolean, inApp: Boolean, email: Boolean }, { _id: false }),
      default: undefined,
      select: false,
    },
    addresses: {
      type: [addressSchema],
      default: [],
    },
    seller: {
      type: sellerSchema,
      default: undefined,
    },
    // True until the new member has their welcome coupon and email (services/welcome.ts).
    welcomePending: {
      type: Boolean,
      select: false,
    },
    // Refer a friend (services/referrals.ts). Their own code, made when it is first needed.
    referralCode: {
      type: String,
      select: false,
    },
    // Who referred them: set by the server when the account is created, and never changed.
    referredBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      immutable: true,
      select: false,
    },
    referralJoinedAt: {
      type: Date,
      immutable: true,
      select: false,
    },
    // True until the referral is recorded and the new member has the coupon for it (joinReferral).
    referralPending: {
      type: Boolean,
      select: false,
    },
    // Set whenever the password changes; useful for auditing and for invalidating old tokens later.
    passwordChangedAt: {
      type: Date,
      select: false,
    },
    // Closing the account (services/accountClosure.ts): set while it waits to be deleted. Nobody can sign
    // in meanwhile; a sign-in with the right password offers to cancel instead.
    deletionScheduledAt: {
      type: Date,
      default: null,
    },
    // Set when the account was deleted. What is left is an anonymized record that keeps the orders it
    // placed meaningful: no name, email, phone, password or addresses.
    deletedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    toJSON: {
      // Shape every API response: expose `id`, hide internals and the password hash.
      transform: (doc, ret) => {
        ret.id = ret._id.toString();
        delete ret._id;
        delete ret.__v;
        delete ret.password;
        delete ret.googleId;
        delete ret.passwordChangedAt;
        delete ret.welcomePending;
        delete ret.referralCode;
        delete ret.referredBy;
        delete ret.referralJoinedAt;
        delete ret.referralPending;
        delete ret.failedLoginAttempts;
        delete ret.lockedUntil;
        delete ret.blockedAt;
        delete ret.blockedBy;
        delete ret.blockReason;
        delete ret.lastFailedLoginAt;
        delete ret.devicesRevokedAt;
        delete ret.notificationPreferences;
        delete ret.phoneLookup;
        delete ret.chatAccess;
        return ret;
      },
    },
  },
);

// Hash the password whenever it is set or changed.
// A password already hashed at sign-up (kept hashed while the email was being verified) is
// marked with $locals.passwordHashed so it isn't hashed a second time.
userSchema.pre('save', async function () {
  if (!this.isModified('password') || this.$locals.passwordHashed) return;
  this.password = await bcrypt.hash(this.password, SALT_ROUNDS);
});

// Admin dashboard: customer counts and sign-ups over time.
userSchema.index({ role: 1, createdAt: -1 });
// Admin user management (services/adminUsers.ts): by status, by last sign-in, by name.
userSchema.index({ isActive: 1, createdAt: -1 });
userSchema.index({ lastLoginAt: -1 });
userSchema.index({ name: 1 });
// Accounts waiting to be deleted (services/accountClosure.ts).
userSchema.index({ deletionScheduledAt: 1 }, { sparse: true });
// One shop per name; admin list of seller applications by status.
userSchema.index({ 'seller.slug': 1 }, { unique: true, sparse: true });
userSchema.index({ 'seller.nameKey': 1 }, { unique: true, sparse: true });
userSchema.index({ 'seller.previousSlugs': 1 }, { sparse: true });
userSchema.index({ 'seller.status': 1, 'seller.appliedAt': -1 });

// The few members whose welcome was interrupted.
userSchema.index({ createdAt: 1 }, { partialFilterExpression: { welcomePending: true } });
// The same for referrals (another name, as the fields are the same). One account per referral code.
userSchema.index({ createdAt: 1, _id: 1 }, { name: 'referral_pending', partialFilterExpression: { referralPending: true } });
userSchema.index({ referralCode: 1 }, { unique: true, sparse: true });
// The admin's search by phone number (the numbers themselves are encrypted).
userSchema.index({ phoneLookup: 1 }, { sparse: true });

// Phone, date of birth and the addresses' phone and street are encrypted in the database and plain text in
// the application (models/plugins/encryptedFields.ts).
userSchema.plugin(encryptedFieldsPlugin, { collection: 'users' });

userSchema.methods.comparePassword = function (candidate) {
  return bcrypt.compare(candidate, this.password);
};

export default mongoose.model('User', userSchema);
