import type { OnboardingRole } from '@shopsphere/shared';
import mongoose from 'mongoose';
import { ONBOARDING_ROLES, TOUR_STEPS } from '../config/onboardingConfig.ts';

// How far an account is with its first steps (services/onboarding.ts). Made when the account is created, or when
// an older account starts the tour. Which setup tasks are done is never stored: that is in the account's own data.

export interface OnboardingDoc {
  userId: mongoose.Types.ObjectId;
  role: OnboardingRole;
  welcomeModalSeen: boolean;
  tourStarted: boolean;
  tourCompleted: boolean;
  skippedTour: boolean;
  currentTourStep: number;
  /** The card on the dashboard was put away. */
  widgetDismissed: boolean;
  /** Sellers: true from the approval of the shop until the seller welcome is saved (services/welcome.ts). */
  sellerWelcomePending?: boolean;
  sellerWelcomedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const userOnboardingSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    role: { type: String, enum: ONBOARDING_ROLES, required: true, immutable: true },
    welcomeModalSeen: { type: Boolean, default: false },
    tourStarted: { type: Boolean, default: false },
    tourCompleted: { type: Boolean, default: false },
    skippedTour: { type: Boolean, default: false },
    currentTourStep: { type: Number, min: 1, max: Math.max(...Object.values(TOUR_STEPS)), default: 1 },
    widgetDismissed: { type: Boolean, default: false },
    sellerWelcomePending: { type: Boolean },
    sellerWelcomedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

// One for each account and role, whatever is retried.
userOnboardingSchema.index({ userId: 1, role: 1 }, { unique: true });
// The few sellers whose welcome was interrupted.
userOnboardingSchema.index({ updatedAt: 1 }, { partialFilterExpression: { sellerWelcomePending: true } });

export default mongoose.model('UserOnboarding', userOnboardingSchema);
