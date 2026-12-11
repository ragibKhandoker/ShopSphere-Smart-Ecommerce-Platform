// Shapes of the Seller Center API (/api/seller) and admin seller review (/api/admin/sellers).
import type { BusinessType, SellerInfo, SellerStatus } from './account.ts';
import type { OrderStatus, PaymentStatus } from './order.ts';

export interface SellerProduct {
  _id: string;
  id: string;
  title: string;
  brand: string;
  category: string;
  description: string;
  highlights: string[];
  price: number;
  oldPrice?: number;
  discount: number;
  stock: number;
  sold: number;
  rating: number;
  image: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProductInput {
  title: string;
  brand: string;
  category: string;
  description: string;
  highlights: string[];
  price: number;
  /** null clears the regular (crossed-out) price. */
  oldPrice: number | null;
  stock: number;
  image: string;
}

export type StockFilter = 'all' | 'in_stock' | 'low_stock' | 'out_of_stock' | 'hidden';

export interface SellerOrderItem {
  productId: string;
  title: string;
  image: string;
  price: number;
  quantity: number;
}

/** An order as a seller sees it: only their own lines, no customer contact details. */
export interface SellerOrder {
  id: string;
  orderNumber: string;
  createdAt: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  customerName: string;
  city: string;
  items: SellerOrderItem[];
  subtotal: number;
}

export interface SellerOverview {
  seller: SellerInfo;
  stats: {
    products: number;
    liveProducts: number;
    outOfStock: number;
    lowStock: number;
    orders: number;
    pendingOrders: number;
    unitsSold: number;
    revenue: number;
  };
  recentOrders: SellerOrder[];
  lowStock: { id: string; title: string; image: string; stock: number; price: number }[];
}

export interface ShopInput {
  shopName: string;
  businessType: BusinessType;
  description: string;
}

export interface Paged {
  total: number;
  page: number;
  pages: number;
}

/** A seller account in the admin review list. */
export interface SellerApplication {
  id: string;
  name: string;
  email: string;
  phone: string;
  avatar: string;
  createdAt: string;
  products: number;
  seller: SellerInfo;
}

export type SellerCounts = Record<SellerStatus, number>;
