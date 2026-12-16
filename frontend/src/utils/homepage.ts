import { Clock3, Flame, Heart, Sparkles, Tag, Trophy, type LucideIcon } from 'lucide-react';
import type { Product } from '../types/catalog.ts';
import type { Shelf, ShelfKey, ShelfSlug } from '../types/homepage.ts';
import { formatPrice } from './format.js';

// What each homepage shelf is called, where its View All goes and which badge its cards wear
// (docs/HOMEPAGE_SHELVES.md). The products themselves always come from the server.

export const UNDER_PRICE = 500;

export interface CardBadge {
  label: string;
  tone: 'deal' | 'new' | 'hot' | 'best' | 'value';
}

export interface ShelfConfig {
  key: ShelfKey;
  slug: ShelfSlug;
  title: string;
  eyebrow: string;
  icon: LucideIcon;
  /** The line under the title. */
  subtitle: (shelf?: Shelf) => string;
  /** View All: the shop with the same filters where it has them, otherwise the shelf's own page. */
  viewAll: string;
  /** The label on each card's photo; the discount is shown by the card itself. */
  badge?: (product: Product, index: number, shelf: Shelf) => CardBadge | null;
  /** What the shelf says when it has nothing. */
  empty: { title: string; text: string };
  /** Flash deals: the sold bar on each card. */
  showStock?: boolean;
}

const listOf = (names: string[]) =>
  names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

export const SHELVES: Record<ShelfKey, ShelfConfig> = {
  flashDeals: {
    key: 'flashDeals',
    slug: 'flash-deals',
    title: 'Flash Deals',
    eyebrow: 'Limited time',
    icon: Clock3,
    subtitle: () => 'Big discounts for a short time, while stock lasts',
    viewAll: '/shop?deal=flash&sort=discount&stock=in_stock',
    badge: () => ({ label: 'Flash deal', tone: 'deal' }),
    empty: { title: 'No flash deals right now', text: 'New deals start often. Have a look at everything on sale in the meantime.' },
    showStock: true,
  },
  newArrivals: {
    key: 'newArrivals',
    slug: 'new-arrivals',
    title: 'New Arrivals',
    eyebrow: 'Just landed',
    icon: Sparkles,
    subtitle: () => 'The latest products added to ShopSphere',
    viewAll: '/shop?sort=newest',
    badge: () => ({ label: 'New', tone: 'new' }),
    empty: { title: 'Nothing new yet', text: 'New products will show up here as soon as they are added.' },
  },
  trending: {
    key: 'trending',
    slug: 'trending',
    title: 'Trending Now',
    eyebrow: 'Popular this week',
    icon: Flame,
    subtitle: () => 'What shoppers are viewing, saving and buying the most this week',
    viewAll: '/collections/trending',
    badge: () => ({ label: 'Trending', tone: 'hot' }),
    empty: { title: 'Nothing trending yet', text: 'As shoppers browse and buy, the most popular products will appear here.' },
  },
  bestSellers: {
    key: 'bestSellers',
    slug: 'best-sellers',
    title: 'Best Sellers',
    eyebrow: 'Customer favourites',
    icon: Trophy,
    subtitle: () => 'Our most-bought products, from delivered orders',
    viewAll: '/collections/best-sellers',
    badge: (_product, index, shelf) => {
      const sold = shelf.scores?.[index];
      return { label: index < 3 ? `#${index + 1} Best seller` : sold ? `${sold.toLocaleString('en-IN')} sold` : 'Best seller', tone: 'best' };
    },
    empty: { title: 'No best sellers yet', text: 'Products appear here once their orders have been delivered.' },
  },
  under500: {
    key: 'under500',
    slug: 'under-500',
    title: `Under ${formatPrice(UNDER_PRICE)}`,
    eyebrow: 'Budget picks',
    icon: Tag,
    subtitle: () => `Affordable products under ${formatPrice(UNDER_PRICE)}`,
    viewAll: `/shop?max=${UNDER_PRICE}&stock=in_stock&sort=price_asc`,
    badge: () => ({ label: `Under ${formatPrice(UNDER_PRICE)}`, tone: 'value' }),
    empty: { title: `Nothing under ${formatPrice(UNDER_PRICE)} right now`, text: 'Check back soon, or browse everything on sale.' },
  },
  forYou: {
    key: 'forYou',
    slug: 'for-you',
    title: 'Recommended for You',
    eyebrow: 'Picked for you',
    icon: Heart,
    subtitle: (shelf) =>
      shelf?.basis === 'personal' && shelf.interests?.length
        ? `Based on your interest in ${listOf(shelf.interests)}`
        : shelf?.basis === 'personal'
          ? 'Based on what you have viewed, saved and bought'
          : 'Popular with shoppers right now. Sign in and shop to see picks based on your interests',
    viewAll: '/collections/for-you',
    empty: { title: 'No recommendations yet', text: 'Browse a few products and we will suggest more like them.' },
  },
};

/** The order of the shelves on the homepage. */
export const SHELF_ORDER: ShelfKey[] = ['flashDeals', 'newArrivals', 'trending', 'bestSellers', 'under500', 'forYou'];

export const shelfBySlug = (slug: string | undefined) => Object.values(SHELVES).find((s) => s.slug === slug);

/** A flash deal's end in the server's clock, or null for one without an end. */
export const dealEnd = (product: Product) => (product.flashSaleEndsAt ? Date.parse(product.flashSaleEndsAt) : null);

/** Deals still running at `serverNow`. */
export const runningDeals = (products: Product[], serverNow: number) =>
  products.filter((p) => {
    const end = dealEnd(p);
    return end === null || end > serverNow;
  });

/** "2d 04:05:09" or "04:05:09". */
export const timeLeft = (ms: number) => {
  const total = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(total / 86_400);
  const pad = (n: number) => String(n).padStart(2, '0');
  const clock = `${pad(Math.floor((total % 86_400) / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
  return days ? `${days}d ${clock}` : clock;
};
