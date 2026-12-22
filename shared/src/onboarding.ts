// /api/v1/onboarding: the first steps of a new account (docs/ONBOARDING.md).
import type { ApiOk, IsoDate } from './common.ts';
import type { ProfileFieldKey } from './user.ts';

/** Admins have no onboarding. */
export type OnboardingRole = 'customer' | 'seller';

export type StoreTaskKey =
  | 'storeLogo'
  | 'storeName'
  | 'storeDescription'
  | 'contactInformation'
  | 'businessInformation'
  | 'sellerVerification'
  | 'firstProduct'
  | 'storeSettings';

export type OnboardingTaskKey = ProfileFieldKey | StoreTaskKey;

/** One thing on a checklist. Whether it is done is read from the account's own data every time. */
export interface SetupTask<K extends string = OnboardingTaskKey> {
  key: K;
  /** false: nice to have. The setup is complete without it. */
  required: boolean;
  weight: number;
  complete: boolean;
  /** How many points the percentage goes up by doing this now. 0 when it is done, or when the setup is complete already. */
  gain: number;
}

export interface SetupProgress<K extends string = OnboardingTaskKey> {
  /** 100 exactly when everything required is done. */
  percentage: number;
  isComplete: boolean;
  tasks: SetupTask<K>[];
}

export interface OnboardingTour {
  started: boolean;
  completed: boolean;
  skipped: boolean;
  /** From 1. */
  currentStep: number;
  totalSteps: number;
}

export interface OnboardingStatus {
  role: OnboardingRole;
  /** The welcome dialog still has to be shown. Never for a seller whose shop isn't approved yet. */
  showWelcome: boolean;
  /** The "get started" card belongs on the dashboard. */
  showWidget: boolean;
  tour: OnboardingTour;
  setup: SetupProgress;
  /** null: this account has no onboarding (it is older than the feature) and hasn't started the tour. */
  startedAt: IsoDate | null;
}

/** GET /onboarding/status, and the answer of all the others. */
export type OnboardingResponse = ApiOk<{ onboarding: OnboardingStatus }>;

/** In every body `role` may be left out. It has to be the account's own: it can't be chosen. */
interface WithRole {
  role?: OnboardingRole;
}

/** PATCH /onboarding/tour. At least one of the three. Only a restart makes a completed tour unfinished again. */
export interface UpdateTourRequest extends WithRole {
  currentStep?: number;
  tourCompleted?: boolean;
  skippedTour?: boolean;
}

/** PATCH /onboarding/tasks: checks a task against the account's data. 409 when it isn't done. */
export interface CheckTaskRequest extends WithRole {
  taskId: OnboardingTaskKey;
  completed: boolean;
}

/** PATCH /onboarding/widget */
export interface UpdateWidgetRequest extends WithRole {
  dismissed: boolean;
}
