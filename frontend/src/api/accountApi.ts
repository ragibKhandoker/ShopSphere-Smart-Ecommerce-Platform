// My Account calls (/api/v1/users, /api/v1/auth/sessions and /devices). Every one is protected: `request` sends the access token.
import type {
  AddressesChangedResponse,
  AddressesResponse,
  ChangePasswordRequest,
  ChangePasswordResponse,
  DeviceChangedResponse,
  DeviceDetails,
  DeviceResponse,
  DevicesResponse,
  ProfileCompletionResponse,
  ProfileResponse,
  RecognizedDevice,
  RevokeDevicesResponse,
  RevokeOtherSessionsResponse,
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
import { ownAction } from '../utils/ownActions.ts';
import { request, send } from './client.ts';

export const accountApi = {
  getProfile: () => request<ProfileResponse>('/users/profile'),
  updateProfile: (data: UpdateUserRequest) =>
    ownAction(['Profile updated', 'Email address changed'], () => send<UserResponse>('PUT', '/users/profile', data)),
  getCompletion: () => request<ProfileCompletionResponse>('/users/profile/completion'),
  /** Emails a code to the account's address, to confirm it. */
  sendEmailCode: () => send<SendEmailCodeResponse>('POST', '/users/profile/email/send-code'),
  verifyEmailCode: (code: string) =>
    ownAction(['Email address verified'], () => send<UserResponse>('POST', '/users/profile/email/verify', { code } satisfies VerifyEmailCodeRequest)),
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
  changePassword: (data: ChangePasswordRequest) =>
    ownAction(['Password changed', 'Password added'], () => send<ChangePasswordResponse>('PUT', '/users/change-password', data)),

  // Where the user is signed in (/api/v1/auth/sessions).
  getSessions: async (): Promise<SignInSession[]> => (await request<SessionsResponse>('/auth/sessions')).data.sessions,
  revokeSession: (id: string) => send<RevokeSessionResponse>('DELETE', `/auth/sessions/${encodeURIComponent(id)}`),
  /** Signs out everywhere except here. */
  revokeOtherSessions: () => send<RevokeOtherSessionsResponse>('POST', '/auth/sessions/revoke-others'),

  // The devices the account has signed in from (/api/v1/auth/devices).
  getDevices: async (): Promise<RecognizedDevice[]> => (await request<DevicesResponse>('/auth/devices')).data.devices,
  getDevice: async (id: string): Promise<DeviceDetails> => (await request<DeviceResponse>(`/auth/devices/${encodeURIComponent(id)}`)).data.device,
  /** It stays recognised. */
  signOutDevice: (id: string) => send<DeviceChangedResponse>('POST', `/auth/devices/${encodeURIComponent(id)}/sign-out`),
  /** Signs it out too. */
  revokeDevice: (id: string) => send<DeviceChangedResponse>('POST', `/auth/devices/${encodeURIComponent(id)}/revoke`),
  removeDevice: (id: string) => send<DeviceChangedResponse>('DELETE', `/auth/devices/${encodeURIComponent(id)}`),
  revokeOtherDevices: () => send<RevokeDevicesResponse>('POST', '/auth/devices/revoke-all'),
};
