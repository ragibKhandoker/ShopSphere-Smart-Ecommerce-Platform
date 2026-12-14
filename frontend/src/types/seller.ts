// The Seller Center and the admin's seller review: from the API contract (shared/src/seller.ts), under the names this app uses.
import type { SellerOrderListResponse, SellerOrderNoteListResponse, SellerOrderQuery } from '@shopsphere/shared';

export type {
  PaginationMeta as Paged,
  SellerApplication,
  SellerCounts,
  SellerNoteFilter,
  SellerOrder,
  SellerOrderCounts,
  SellerOrderDetails,
  SellerOrderEvent,
  SellerOrderItem,
  SellerOrderStats,
  SellerOverview,
  SellerProduct,
  SellerProductRequest as ProductInput,
  SellerSettableStatus,
  ShopPhoto,
  StockFilter,
  UpdateSellerOrderRequest as UpdateSellerOrderInput,
  UpdateShopRequest as ShopInput,
} from '@shopsphere/shared';

/** One page of the seller's orders. */
export type SellerOrderPage = Omit<SellerOrderListResponse, 'success'>;

export type SellerNotePage = Omit<SellerOrderNoteListResponse, 'success'>;

/** What the order list is filtered by, all filled in. */
export type SellerOrderFilters = Required<Omit<SellerOrderQuery, 'limit'>>;
