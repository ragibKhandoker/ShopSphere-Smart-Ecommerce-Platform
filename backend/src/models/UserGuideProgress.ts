import type { GuideStep, GuideTask, GuideType } from '@shopsphere/shared';
import mongoose from 'mongoose';
import { GUIDE_TYPES } from '../config/guideConfig.ts';

// How far an account is in one of the "How It Works" guides (services/guideProgress.ts). One document per
// account and guide, made when there is something to save.

export interface GuideProgressDoc {
  userId: mongoose.Types.ObjectId;
  guideType: GuideType;
  completedSteps: GuideStep[];
  currentStep: number;
  completionPercentage: number;
  isCompleted: boolean;
  completedAt?: Date | null;
  /** Ticked by hand. What the account's data shows is looked up every time instead. */
  tickedTasks: GuideTask[];
  createdAt: Date;
  updatedAt: Date;
}

const userGuideProgressSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    guideType: { type: String, enum: GUIDE_TYPES, required: true, immutable: true },
    completedSteps: { type: [String], default: [] },
    currentStep: { type: Number, min: 1, default: 1 },
    completionPercentage: { type: Number, min: 0, max: 100, default: 0 },
    isCompleted: { type: Boolean, default: false },
    completedAt: { type: Date, default: null },
    tickedTasks: { type: [String], default: [] },
  },
  { timestamps: true },
);

userGuideProgressSchema.index({ userId: 1, guideType: 1 }, { unique: true });

export default mongoose.model('UserGuideProgress', userGuideProgressSchema);
