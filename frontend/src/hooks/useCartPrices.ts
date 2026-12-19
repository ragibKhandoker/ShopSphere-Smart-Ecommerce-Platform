import { useEffect, useMemo, useState } from 'react';
import { campaignApi } from '../api/campaignApi.ts';
import { useShop } from '../context/ShopContext.tsx';
import type { CartLinePrice } from '../types/campaign.ts';

/** The server's limits per request (models/Order.ts). */
const MAX_PER_REQUEST = 20;
const MAX_ITEM_QTY = 10;

interface CartNow {
  /** By product id. */
  lines: Map<string, CartLinePrice>;
  /** Deleted or taken off sale. */
  gone: Set<string>;
}

const UNKNOWN: CartNow = { lines: new Map(), gone: new Set() };

/**
 * What the cart's products cost and how many are left right now. The cart takes over the prices. Asked again when
 * the cart's products change, and when `again` does.
 */
export default function useCartPrices(active: boolean, again: unknown = 0) {
  const { cart, updatePrices } = useShop();
  const [state, setState] = useState(UNKNOWN);
  const ids = useMemo(() => cart.map((i) => i.id).join(), [cart]);

  useEffect(() => {
    if (!active || !ids) return;
    let gone = false;
    const all = ids.split(',');
    const parts = Array.from({ length: Math.ceil(all.length / MAX_PER_REQUEST) }, (_, i) => all.slice(i * MAX_PER_REQUEST, (i + 1) * MAX_PER_REQUEST));
    Promise.all(parts.map((part) => campaignApi.cartPrices(part.map((productId) => ({ productId, quantity: 1 })))))
      .then((answers) => {
        if (gone) return;
        const prices = answers.flatMap((a) => a.prices);
        const lines = new Map(prices.map((p) => [p.productId, p]));
        setState({ lines, gone: new Set(all.filter((id) => !lines.has(id))) });
        updatePrices(prices.map(({ productId, price }) => ({ productId, price })));
      })
      // The cart stays as it is; checkout asks again, and the server works out the order anyway.
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [active, ids, again, updatePrices]);

  return state;
}

/** The last price drop, if it came after the product went in the cart. */
export const dropSince = (line: CartLinePrice | undefined, addedAt?: string) => (line?.priceDrop && addedAt && line.priceDrop.at > addedAt ? line.priceDrop : null);

/** The most of it that can be in one order. */
export const maxQtyOf = (line?: CartLinePrice) => Math.min(MAX_ITEM_QTY, line?.stock ?? MAX_ITEM_QTY);
