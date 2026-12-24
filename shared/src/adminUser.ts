// /api/v1/admin/users: every account, for admins (docs/USER_MANAGEMENT.md).
import type { ApiOk, IsoDate, PaginatedResponse } from './common.ts';
import type { SellerStatus, UserRole } from './user.ts';

/** Blocked accounts can't sign in or use the API (User.isActive false). */
export type AccountStatus = 'active' | 'blocked';

export type RegisteredWithin = 'all' | 'today' | '7d' | '30d' | '90d' | 'custom';
/** recent: signed in within 7 days. inactive7 / inactive30: signed in before, but not for that long. */
export type LastLoginFilter = 'all' | 'recent' | 'inactive7' | 'inactive30' | 'never';
export type AdminUserSortBy = 'name' | 'createdAt' | 'lastLoginAt' | 'id';
export type AdminUserSortOrder = 'asc' | 'desc';

/** GET /api/v1/admin/users */
export interface AdminUserQuery {
  /** Name, email, phone or user id (the whole id, or its last characters). */
  search?: string;
  status?: 'all' | AccountStatus;
  role?: 'all' | UserRole;
  registered?: RegisteredWithin;
  /** registered=custom: days, YYYY-MM-DD, both included. */
  from?: string;
  to?: string;
  lastLogin?: LastLoginFilter;
  sortBy?: AdminUserSortBy;
  sortOrder?: AdminUserSortOrder;
  page?: number;
  /** 10, 20, 50 or 100. */
  limit?: number;
}

/** One row of the list. */
export interface AdminUser {
  id: string;
  name: string;
  email: string;
  phone: string;
  /** Photo URL, '' for none. */
  avatar: string;
  role: UserRole;
  status: AccountStatus;
  isEmailVerified: boolean;
  createdAt: IsoDate;
  /** null: no sign-in recorded. */
  lastLoginAt: IsoDate | null;
  /** Sellers: the shop. */
  shopName: string | null;
}
export type AdminUserListResponse = PaginatedResponse<'users', AdminUser>;

export interface AdminUserStats {
  total: number;
  active: number;
  blocked: number;
  /** Signed up in the last 30 days. */
  newLast30Days: number;
  byRole: Record<UserRole, number>;
}
export type AdminUserStatsResponse = ApiOk<{ stats: AdminUserStats }>;

export type UserAuditAction = 'block' | 'unblock';

/** One admin action on an account. */
export interface UserAuditEntry {
  id: string;
  action: UserAuditAction;
  reason: string;
  /** The admin who did it; null when that account was deleted. */
  admin: { id: string; name: string; email: string } | null;
  createdAt: IsoDate;
}

export interface AdminUserOrder {
  id: string;
  orderNumber: string;
  status: string;
  total: number;
  createdAt: IsoDate;
}

export interface AdminUserDetail extends AdminUser {
  /** Why and when it was blocked, while it is. */
  block: { at: IsoDate | null; reason: string; by: { id: string; name: string } | null } | null;
  seller: { shopName: string; slug: string; status: SellerStatus } | null;
  activity: {
    orders: number;
    /** What the customer paid for orders that weren't cancelled, in taka. */
    spent: number;
    reviews: number;
    /** Sign-ins that are still open. */
    activeSessions: number;
    recentOrders: AdminUserOrder[];
  };
  /** Newest first, at most 20. */
  history: UserAuditEntry[];
  /** The signed-in admin may block / unblock this account. false for themselves and for admins. */
  canChangeStatus: boolean;
}
export type AdminUserResponse = ApiOk<{ user: AdminUserDetail }>;

/** PATCH /api/v1/admin/users/:id/block */
export interface BlockUserBody {
  /** Optional, at most 300 characters. Only admins see it. */
  reason?: string;
}
/** DELETE /api/v1/admin/users/:id. completed false: a step failed and is tried again; the email isn't free yet. */
export type RemoveUserResponse = ApiOk<{ message: string; completed: boolean; stats: AdminUserStats }>;
export type UserStatusResponse = ApiOk<{ message: string; user: AdminUserDetail; stats: AdminUserStats }>;
