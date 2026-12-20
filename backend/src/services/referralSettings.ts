import type { ReferralProgram, ReferralSettings as Settings } from '@shopsphere/shared';
import { REFERRAL_DEFAULTS } from '../config/referralConfig.ts';
import ReferralSettings, { REFERRAL_SETTINGS_ID } from '../models/ReferralSettings.ts';

const KEYS = Object.keys(REFERRAL_DEFAULTS) as (keyof Settings)[];

/** The rules in use: what an admin saved, or the defaults. */
export const getReferralSettings = async (): Promise<Settings> => {
  const saved = (await ReferralSettings.findById(REFERRAL_SETTINGS_ID).lean()) as unknown as Partial<Settings> | null;
  return Object.fromEntries(KEYS.map((k) => [k, saved?.[k] ?? REFERRAL_DEFAULTS[k]])) as unknown as Settings;
};

export const saveReferralSettings = async (settings: Settings, adminId: string) => {
  await ReferralSettings.updateOne({ _id: REFERRAL_SETTINGS_ID }, { $set: { ...settings, updatedBy: adminId } }, { upsert: true });
  return getReferralSettings();
};

/** Without the limits against abuse. */
export const programOf = ({ dailyInviteLimit: _d, invitesPerEmail: _e, inviteWindowDays: _w, ...program }: Settings): ReferralProgram => program;
