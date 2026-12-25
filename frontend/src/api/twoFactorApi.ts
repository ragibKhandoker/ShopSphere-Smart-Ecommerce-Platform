// Two-step sign-in calls (/api/v1/auth/two-factor). `enable`, `confirm` and `disable` need the user signed in;
// `verify` finishes a sign-in, so it belongs to useAuth().verifyTwoFactor.
import type {
  ResendTwoFactorRequest,
  SignedInResponse,
  TwoFactorChangedResponse,
  TwoFactorCodeResponse,
  TwoFactorPasswordRequest,
  VerifyTwoFactorRequest,
} from '@shopsphere/shared';
import { ownAction, ownSignIn } from '../utils/ownActions.ts';
import { send } from './client.ts';

export const twoFactorApi = {
  /** The right code opens the session, like a sign-in without two steps. */
  verify: (data: VerifyTwoFactorRequest) => ownSignIn(() => send<SignedInResponse>('POST', '/auth/two-factor/verify', data)),
  /** Emails another code for the same challenge; the old one stops working. */
  resend: (challengeToken: string) =>
    send<TwoFactorCodeResponse>('POST', '/auth/two-factor/resend', { challengeToken } satisfies ResendTwoFactorRequest),

  /** Emails a code. Nothing is turned on until `confirm`. */
  enable: (currentPassword: string) =>
    send<TwoFactorCodeResponse>('PATCH', '/auth/two-factor/enable', { currentPassword } satisfies TwoFactorPasswordRequest),
  confirm: (data: VerifyTwoFactorRequest) =>
    ownAction(['Two-step sign-in is on'], () => send<TwoFactorChangedResponse>('POST', '/auth/two-factor/enable/verify', data)),
  disable: (currentPassword: string) =>
    ownAction(['Two-step sign-in is off'], () =>
      send<TwoFactorChangedResponse>('PATCH', '/auth/two-factor/disable', { currentPassword } satisfies TwoFactorPasswordRequest),
    ),
};
