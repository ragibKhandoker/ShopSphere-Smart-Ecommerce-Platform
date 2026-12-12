// My Account calls (/api/users, /api/auth/sessions). Every one is protected: `request` sends the access token.
import type {
  Address,
  AddressInput,
  PasswordInput,
  ProfileCompletion,
  ProfileInput,
  SignInSession,
  User,
  VerificationInfo,
} from '../types/account.ts';
import { request } from './client.js';

interface ProfileResponse {
  user: User;
  /** False for Google accounts that have never set a password. */
  hasPassword: boolean;
}

interface AddressesResponse {
  /** Default address first, then newest first. */
  addresses: Address[];
}

const send = <T>(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> =>
  request(path, { method, ...(body !== undefined && { body: JSON.stringify(body) }) });

export const accountApi = {
  getProfile: (): Promise<ProfileResponse> => request('/users/profile'),
  updateProfile: (data: ProfileInput) => send<{ user: User; message: string }>('PUT', '/users/profile', data),
  getCompletion: (): Promise<ProfileCompletion> => request('/users/profile/completion'),
  /** Emails a code to the account's address, to confirm it. */
  sendEmailCode: () =>
    send<{ message: string; verification: Omit<VerificationInfo, 'ticket'> }>('POST', '/users/profile/email/send-code'),
  verifyEmailCode: (code: string) => send<{ user: User; message: string }>('POST', '/users/profile/email/verify', { code }),
  /** Sends the image file itself as the request body (JPEG, PNG or WebP). */
  uploadPhoto: (image: Blob): Promise<{ user: User; message: string }> =>
    request('/users/profile/photo', { method: 'PUT', body: image, headers: { 'Content-Type': image.type } }),
  removePhoto: () => send<{ user: User; message: string }>('DELETE', '/users/profile/photo'),

  getAddresses: (): Promise<AddressesResponse> => request('/users/addresses'),
  addAddress: (data: AddressInput) => send<AddressesResponse & { address: Address }>('POST', '/users/addresses', data),
  updateAddress: (id: string, data: AddressInput) =>
    send<AddressesResponse & { address: Address }>('PUT', `/users/addresses/${encodeURIComponent(id)}`, data),
  deleteAddress: (id: string) => send<AddressesResponse>('DELETE', `/users/addresses/${encodeURIComponent(id)}`),
  setDefaultAddress: (id: string) =>
    send<AddressesResponse>('PATCH', `/users/addresses/${encodeURIComponent(id)}/default`),

  /** Also signs the user out on their other devices (signedOutSessions of them). */
  changePassword: (data: PasswordInput) =>
    send<{ message: string; signedOutSessions: number }>('PUT', '/users/change-password', data),

  // Where the user is signed in (/api/auth/sessions).
  getSessions: async (): Promise<SignInSession[]> =>
    ((await request('/auth/sessions')) as { data: { sessions: SignInSession[] } }).data.sessions,
  revokeSession: (id: string) =>
    send<{ message: string; data: { current: boolean } }>('DELETE', `/auth/sessions/${encodeURIComponent(id)}`),
};
