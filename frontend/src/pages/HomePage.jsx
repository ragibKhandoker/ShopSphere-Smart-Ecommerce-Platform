import { api } from '../api/client.ts';
import BrandStrip from '../components/home/BrandStrip.jsx';
import CategorySection from '../components/home/CategorySection.tsx';
import HeroSection from '../components/home/HeroSection.jsx';
import Newsletter from '../components/home/Newsletter.jsx';
import PromoBanners from '../components/home/PromoBanners.jsx';
import ServiceStrip from '../components/home/ServiceStrip.jsx';
import Testimonials from '../components/home/Testimonials.jsx';
import WideBanner from '../components/home/WideBanner.jsx';
import HomepageShelves from '../components/shelves/HomepageShelves.tsx';
import HomeCampaignSection from '../components/campaigns/HomeCampaignSection.tsx';
import { useCategories } from '../context/CategoryContext.tsx';
import useApi from '../hooks/useApi.js';
import useHomepageShelves from '../hooks/useHomepageShelves.ts';

export default function HomePage() {
  const { tree, categories } = useCategories();
  // Two rows of tiles: main categories first, then sub-categories to fill the rows.
  const tiles = [...tree, ...categories.filter((c) => c.level > 1)].slice(0, 10);
  const banners = useApi(() => api.getBanners(), []);
  // Flash Deals, New Arrivals, Trending, Best Sellers, Under 500 Tk and For You: one request, real data only.
  const shelves = useHomepageShelves();
  const brands = useApi(() => api.getBrands(), []);
  const testimonials = useApi(() => api.getTestimonials(), []);

  if (banners.error) {
    return (
      <div className="container empty-state empty-state--error">
        <strong>Couldn’t reach the ShopSphere server.</strong>
        <span>{banners.error}</span>
        <span>
          {import.meta.env.DEV
            ? 'Make sure the backend is running on http://localhost:3000.'
            : 'Please refresh the page in a moment.'}
        </span>
      </div>
    );
  }

  const byPlacement = (p) => (banners.data || []).filter((b) => b.placement === p);

  // Nothing in the database yet: say so instead of rendering empty sections.
  const storeIsEmpty =
    !banners.loading && !brands.loading && !banners.data?.length && !brands.data?.length;

  if (storeIsEmpty) {
    return (
      <div className="container empty-state store-empty">
        <strong>The store has no products yet</strong>
        <span>
          Restart the backend (it adds demo data to an empty database automatically) or run{' '}
          <code>npm run seed</code> in the <code>backend</code> folder, then refresh this page.
        </span>
      </div>
    );
  }

  return (
    <>
      <HeroSection slides={byPlacement('hero')} sideBanners={byPlacement('side')} loading={banners.loading} />
      <ServiceStrip />
      {tiles.length > 0 && <CategorySection categories={tiles} />}
      {/* Scheduled flash sales (docs/CAMPAIGNS.md): the live one, or else the next, with its countdown. */}
      <HomeCampaignSection />
      <HomepageShelves state={shelves} keys={['flashDeals', 'newArrivals']} showsError />
      <PromoBanners banners={byPlacement('promo')} />
      <HomepageShelves state={shelves} keys={['trending', 'bestSellers']} />
      <WideBanner banner={byPlacement('wide')[0]} />
      <HomepageShelves state={shelves} keys={['under500', 'forYou']} />
      <BrandStrip brands={brands.data || []} />
      <Testimonials items={testimonials.data || []} />
      <Newsletter />
    </>
  );
}
