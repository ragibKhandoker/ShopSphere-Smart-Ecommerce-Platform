import { useState } from 'react';
import { api } from '../../api/client.js';
import useApi from '../../hooks/useApi.js';
import SectionTitle from '../common/SectionTitle.jsx';
import ProductGrid from '../product/ProductGrid.jsx';

const TABS = [
  { id: 'new', label: 'New Arrivals', params: { newArrival: true, sort: 'newest' }, link: '/shop?deal=new' },
  { id: 'best', label: 'Best Sellers', params: { bestSeller: true, sort: 'popular' }, link: '/shop?deal=best' },
  { id: 'top', label: 'Top Rated', params: { sort: 'rating' }, link: '/shop?sort=rating' },
];

export default function ProductTabs() {
  const [active, setActive] = useState(TABS[0]);
  const { data, loading } = useApi(() => api.getProducts({ ...active.params, limit: 10 }), [active.id]);

  return (
    <section className="section container">
      <SectionTitle eyebrow="Trending" title="Our Products" linkTo={active.link}>
        <div className="tabs" role="tablist">
          {TABS.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={t.id === active.id}
              className={t.id === active.id ? 'is-active' : ''}
              onClick={() => setActive(t)}
            >
              {t.label}
            </button>
          ))}
        </div>
      </SectionTitle>
      <ProductGrid products={data?.products} loading={loading} skeletons={10} />
    </section>
  );
}
