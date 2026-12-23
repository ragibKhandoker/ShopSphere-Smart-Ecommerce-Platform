import { useCallback, useEffect, useState } from 'react';
import type { Product } from '../types/catalog.ts';

type Listed = Pick<Product, 'id' | 'slug' | 'title'>;

/** A product list's `load`, and the products it brought last: the page's structured data names them (docs/SEO.md). */
export default function useListedProducts<Query, List extends { products: Listed[] }>(load: (query: Query) => Promise<List>) {
  const [products, setProducts] = useState<Listed[]>([]);
  useEffect(() => setProducts([]), [load]);
  const loadAndNote = useCallback(
    async (query: Query) => {
      const list = await load(query);
      setProducts(list.products.map(({ id, slug, title }) => ({ id, slug, title })));
      return list;
    },
    [load],
  );
  return [loadAndNote, products] as const;
}
