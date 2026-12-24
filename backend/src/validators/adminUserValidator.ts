import type { BlockUserBody } from '@shopsphere/shared';
import * as z from 'zod';
import { choice, dayInUrl, idInUrl, optionalInUrl, searchText, withoutTags } from './commonValidator.ts';

// Admin user management (/api/v1/admin/users). Which admin is asking always comes from the access token.

export const PAGE_SIZES = [10, 20, 50, 100] as const;
const SIZE = `limit must be one of ${PAGE_SIZES.join(', ')}`;
const PAGE = 'page must be a whole number from 1';

// GET /api/v1/admin/users
export const listUsersRequest = {
  query: z
    .object({
      search: searchText,
      status: choice('status', ['all', 'active', 'blocked'], 'all'),
      role: choice('role', ['all', 'customer', 'seller', 'admin'], 'all'),
      registered: choice('registered', ['all', 'today', '7d', '30d', '90d', 'custom'], 'all'),
      from: dayInUrl('from'),
      to: dayInUrl('to'),
      lastLogin: choice('lastLogin', ['all', 'recent', 'inactive7', 'inactive30', 'never'], 'all'),
      sortBy: choice('sortBy', ['name', 'createdAt', 'lastLoginAt', 'id'], 'createdAt'),
      sortOrder: choice('sortOrder', ['asc', 'desc'], 'desc'),
      page: optionalInUrl(
        z
          .string(PAGE)
          .regex(/^0*[1-9]\d{0,4}$/, PAGE)
          .transform(Number)
          .default(1),
      ),
      limit: optionalInUrl(
        z
          .string(SIZE)
          .refine((v) => (PAGE_SIZES as readonly number[]).includes(Number(v)), SIZE)
          .transform(Number)
          .default(20),
      ),
    })
    .refine(({ from, to }) => !from || !to || from <= to, { error: 'The first day must not be after the last one', path: ['from'] }),
};
export type UserFilters = z.output<typeof listUsersRequest.query>;

const params = z.object({ id: idInUrl('User not found', 'NOT_FOUND', 404) });

// GET and DELETE /api/v1/admin/users/:id, PATCH /api/v1/admin/users/:id/unblock
export const userRequest = { params };

// PATCH /api/v1/admin/users/:id/block
export const blockUserRequest = {
  params,
  body: z.strictObject({
    // Only admins see it. Control characters become spaces.
    reason: z
      .string('The reason must be a text')
      .overwrite((v) => withoutTags(v).replace(/[\p{Cc}\s]+/gu, ' ').trim())
      .max(300, 'The reason can be at most 300 characters')
      .default(''),
  } satisfies Record<keyof BlockUserBody, z.ZodType>),
};
