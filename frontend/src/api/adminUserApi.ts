// User management (/api/v1/admin/users): admins only, the server checks it on every call.
// Blocking signs the account out everywhere; admins can't block themselves or other admins.
import type { AdminUserListResponse, AdminUserQuery, AdminUserResponse, AdminUserStatsResponse, RemoveUserResponse, UserStatusResponse } from '@shopsphere/shared';
import { request, send, toQuery } from './client.ts';

const one = (id: string) => `/admin/users/${encodeURIComponent(id)}`;

export const adminUserApi = {
  list: (query: AdminUserQuery) => request<AdminUserListResponse>(`/admin/users${toQuery(query)}`),
  stats: () => request<AdminUserStatsResponse>('/admin/users/stats'),
  get: (id: string) => request<AdminUserResponse>(one(id)),
  block: (id: string, reason: string) => send<UserStatusResponse>('PATCH', `${one(id)}/block`, { reason }),
  unblock: (id: string) => send<UserStatusResponse>('PATCH', `${one(id)}/unblock`),
  /** Deletes the account for good; its email address can register again. */
  remove: (id: string) => send<RemoveUserResponse>('DELETE', one(id)),
};
