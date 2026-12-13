// Building blocks of every reply.
//
// Most endpoints put their fields next to `success` ({ success, order }): ApiOk. The ones that put them
// under `data` use ApiResponse. Some older public lists are sent bare, without `success`.

/**
 * A moment in time, as ISO 8601 text: "2026-12-13T09:30:00.000Z". The backend may hand over a Date,
 * which JSON turns into this. Calendar days (YYYY-MM-DD) are plain strings.
 */
export type IsoDate = string & { readonly __isoDate?: true };

/** A reply with its fields at the top level. */
export type ApiOk<T = unknown> = { success: true } & T;

/** A reply that only says what happened. */
export type ApiMessage = ApiOk<{ message: string }>;

/** A reply with its fields under `data`. */
export interface ApiResponse<T> {
  success: true;
  message?: string;
  data: T;
}

export interface PaginationMeta {
  /** Of all pages together. */
  total: number;
  /** From 1. */
  page: number;
  pages: number;
}

/** One page of a list, under the name the endpoint uses: PaginatedResponse<'orders', Order>. */
export type PaginatedResponse<Key extends string, Item> = ApiOk<PaginationMeta & Record<Key, Item[]>>;

export interface PageOptions {
  page?: number;
  limit?: number;
}

export interface SortOptions<Field extends string = string> {
  sortBy?: Field;
  sortOrder?: 'asc' | 'desc';
}

/** What an admin or seller list can be narrowed down by. */
export interface FilterOptions<Status extends string = string> extends PageOptions {
  status?: Status;
  search?: string;
}
