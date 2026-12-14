import { Search, X } from 'lucide-react';
import { useCallback, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { storeApi } from '../../api/storeApi.ts';
import { useCategories } from '../../context/CategoryContext.tsx';
import type { ProductListQuery } from '../../types/filters.ts';
import type { PublicStore } from '../../types/store.ts';
import { storeUrl } from '../../utils/stores.ts';
import ProductBrowser from '../filters/ProductBrowser.tsx';

/** The store's products: searched by ?q=, with the filters, orders and pages of the shop. */
export default function StoreProducts({ store }: { store: PublicStore }) {
  const { tree } = useCategories();
  const [params, setParams] = useSearchParams();
  const q = (params.get('q') ?? '').trim();
  const { slug } = store;

  const load = useCallback((query: ProductListQuery) => storeApi.products(slug, { ...query, search: q, facets: true }), [slug, q]);

  const search = (text: string) => {
    const next = new URLSearchParams(params);
    next.delete('page');
    if (text) next.set('q', text);
    else next.delete('q');
    setParams(next);
  };
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    search(String(new FormData(e.currentTarget).get('q') ?? '').trim());
  };

  return (
    <>
      <form className="store-search" role="search" onSubmit={onSubmit}>
        <Search size={18} aria-hidden="true" />
        {/* The key empties the box when the search is cleared or changed by a link. */}
        <input key={q} name="q" type="search" defaultValue={q} maxLength={80} placeholder={`Search in ${store.shopName}`} aria-label="Search in this store" />
        {q && (
          <button type="button" className="store-search__clear" onClick={() => search('')} aria-label="Clear the search">
            <X size={17} aria-hidden="true" />
          </button>
        )}
        <button type="submit" className="btn btn--primary btn--sm">
          Search
        </button>
      </form>
      <ProductBrowser
        key={`${slug} ${q}`}
        load={load}
        categories={tree}
        usualOrder={q ? undefined : 'Featured'}
        empty={
          q ? (
            <>
              <strong>Nothing found for “{q}” in this store</strong>
              <p>Check the spelling, or try a shorter or more general word.</p>
              <Link to={storeUrl(slug)} className="btn btn--primary">
                See all products
              </Link>
            </>
          ) : (
            <>
              <strong>No products yet</strong>
              <p>{store.shopName} hasn’t listed anything yet. Follow the store and check back soon.</p>
              <Link to="/shop" className="btn btn--primary">
                Browse ShopSphere
              </Link>
            </>
          )
        }
      />
    </>
  );
}
