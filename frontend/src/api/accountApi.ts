// My Account calls (/api/users, /api/auth/sessions). Every one is protected: `request` sends the access token.
import type {
  AddressesChangedResponse,
  AddressesResponse,
  ChangePasswordRequest,
  ChangePasswordResponse,
  ProfileCompletionResponse,
  ProfileResponse,
  RevokeSessionResponse,
  SaveAddressRequest,
  SaveAddressResponse,
  SendEmailCodeResponse,
  SessionsResponse,
  SignInSession,
  UpdateUserRequest,
  UserResponse,
  VerifyEmailCodeRequest,
} from '@shopsphere/shared';
import { request, send } from './client.ts';

export const accountApi = {
  getProfile: () => request<ProfileResponse>('/users/profile'),
  updateProfile: (data: UpdateUserRequest) => send<UserResponse>('PUT', '/users/profile', data),
  getCompletion: () => request<ProfileCompletionResponse>('/users/profile/completion'),
  /** Emails a code to the account's address, to confirm it. */
  sendEmailCode: () => send<SendEmailCodeResponse>('POST', '/users/profile/email/send-code'),
  verifyEmailCode: (code: string) =>
    send<UserResponse>('POST', '/users/profile/email/verify', { code } satisfies VerifyEmailCodeRequest),
  /** Sends the image file itself as the request body (JPEG, PNG or WebP). */
  uploadPhoto: (image: Blob) =>
    request<UserResponse>('/users/profile/photo', { method: 'PUT', body: image, headers: { 'Content-Type': image.type } }),
  removePhoto: () => send<UserResponse>('DELETE', '/users/profile/photo'),

  getAddresses: () => request<AddressesResponse>('/users/addresses'),
  addAddress: (data: SaveAddressRequest) => send<SaveAddressResponse>('POST', '/users/addresses', data),
  updateAddress: (id: string, data: SaveAddressRequest) =>
    send<SaveAddressResponse>('PUT', `/users/addresses/${encodeURIComponent(id)}`, data),
  deleteAddress: (id: string) => send<AddressesChangedResponse>('DELETE', `/users/addresses/${encodeURIComponent(id)}`),
  setDefaultAddress: (id: string) =>
    send<AddressesChangedResponse>('PATCH', `/users/addresses/${encodeURIComponent(id)}/default`),

  /** Also signs the user out on their other devices (signedOutSessions of them). */
  changePassword: (data: ChangePasswordRequest) => send<ChangePasswordResponse>('PUT', '/users/change-password', data),

  // Where the user is signed in (/api/auth/sessions).
  getSessions: async (): Promise<SignInSession[]> => (await request<SessionsResponse>('/auth/sessions')).data.sessions,
  revokeSession: (id: string) => send<RevokeSessionResponse>('DELETE', `/auth/sessions/${encodeURIComponent(id)}`),
};
