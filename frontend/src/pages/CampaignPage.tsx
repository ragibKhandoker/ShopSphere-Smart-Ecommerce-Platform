import { AlertCircle, CalendarClock, Search, SearchX, X, Zap } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { campaignSeo, notFoundSeo } from '../../seo/pages.mjs';
import { ApiError } from '../api/client.ts';
import { campaignApi } from '../api/campaignApi.ts';
import CampaignCountdown from '../components/campaigns/CampaignCountdown.tsx';
import CampaignProductCard from '../components/campaigns/CampaignProductCard.tsx';
import { TYPE_LABELS } from '../components/campaigns/campaignLabels.ts';
import Pagination from '../components/common/Pagination.tsx';
import { site } from '../config/seo.ts';
import useSeo from '../hooks/useSeo.ts';
import type { CampaignProductSort, CampaignProductView, PublicCampaign } from '../types/campaign.ts';
import { syncServerClock } from '../utils/serverClock.ts';

const SORTS: [CampaignProductSort, string][] = [
  ['discount', 'Biggest discount'],
  ['price_asc', 'Price: low to high'],
  ['price_desc', 'Price: high to low'],
  ['ending_stock', 'Almost gone'],
  ['newest', 'Newest'],
];
const SORT_VALUES = SORTS.map(([v]) => v);
const LIMIT = 12;

interface ProductsPage {
  products: CampaignProductView[];
  categories: { slug: string; count: number }[];
  total: number;
  page: number;
  pages: number;
}

const categoryName = (slug: string) => slug.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

// /campaigns/:slug: one sale with its countdown and products. Upcoming sales can be browsed; their products
// cost the regular price until the start. When the countdown reaches zero the page asks the server again.
export default function CampaignPage() {
  const { slug = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const rawSort = params.get('sort') as CampaignProductSort | null;
  const sort: CampaignProductSort = rawSort && SORT_VALUES.includes(rawSort) ? rawSort : 'discount';
  const category = params.get('category') ?? '';
  const search = params.get('search') ?? '';
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1);

  const [campaign, setCampaign] = useState<PublicCampaign | null>(null);
  const [gone, setGone] = useState(false);
  const [error, setError] = useState('');
  const [products, setProducts] = useState<ProductsPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [text, setText] = useState(search);
  const call = useRef(0);

  const load = useCallback(async () => {
    const mine = ++call.current;
    setLoading(true);
    setError('');
    try {
      const [c, p] = await Promise.all([campaignApi.bySlug(slug), campaignApi.products(slug, { sort, category, search, page, limit: LIMIT })]);
      if (mine !== call.current) return;
      syncServerClock(c.serverTime);
      setCampaign(c.campaign);
      setProducts(p);
      setGone(false);
    } catch (err) {
      if (mine !== call.current) return;
      if (err instanceof ApiError && err.status === 404) setGone(true);
      else setError((err as Error).message);
    } finally {
      if (mine === call.current) setLoading(false);
    }
  }, [slug, sort, category, search, page]);

  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => setText(search), [search]);
  useSeo(gone ? notFoundSeo(site, 'Sale') : campaign?.slug === slug ? campaignSeo(site, campaign, params) : null);

  const go = (changes: { sort?: string; category?: string; search?: string; page?: number }) => {
    const next = { sort, category, search, page: 1, ...changes };
    const q = new URLSearchParams();
    if (next.sort !== 'discount') q.set('sort', next.sort);
    if (next.category) q.set('category', next.category);
    if (next.search) q.set('search', next.search);
    if (next.page > 1) q.set('page', String(next.page));
    setParams(q, { preventScrollReset: true });
  };
  const hrefFor = (p: number) => {
    const q = new URLSearchParams(params);
    if (p > 1) q.set('page', String(p));
    else q.delete('page');
    const s = q.toString();
    return `/campaigns/${slug}${s ? `?${s}` : ''}`;
  };

  if (gone) {
    return (
      <div className="container empty-state campaigns-empty">
        <CalendarClock size={30} aria-hidden="true" />
        <h1>This sale has ended</h1>
        <span>The sale prices no longer apply. Other sales may be live right now.</span>
        <Link to="/campaigns" className="btn btn--primary">
          See current sales
        </Link>
      </div>
    );
  }
  if (error && !campaign) {
    return (
      <div className="container empty-state empty-state--error">
        <strong>Couldn’t load this sale</strong>
        <span>{error}</span>
        <button type="button" className="btn btn--ghost" onClick={load}>
          Try again
        </button>
      </div>
    );
  }
  if (!campaign) {
    return (
      <div className="container campaign-page" aria-busy="true">
        <span className="skeleton chero-skel" />
        <div className="hcamp__grid">
          {[0, 1, 2, 3].map((i) => (
            <span key={i} className="skeleton hcamp__skel" />
          ))}
        </div>
      </div>
    );
  }

  const live = campaign.status === 'active';
  return (
    <div className="container campaign-page">
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link to="/">Home</Link>
        <span aria-hidden="true">/</span>
        <Link to="/campaigns">Sales</Link>
        <span aria-hidden="true">/</span>
        <span className="pdp__crumb">{campaign.name}</span>
      </nav>

      <header className={`chero ${campaign.bannerImage ? 'has-banner' : ''} ${live ? 'is-live' : ''}`} style={campaign.bannerImage ? { backgroundImage: `url("${campaign.bannerImage}")` } : undefined}>
        <div className="chero__text">
          <span className={`hcamp__eyebrow ${live ? 'is-live' : ''}`}>
            {live ? <Zap size={14} fill="currentColor" aria-hidden="true" /> : <CalendarClock size={14} aria-hidden="true" />}
            {TYPE_LABELS[campaign.type]} · {live ? 'Live now' : 'Coming soon'}
          </span>
          <h1>{campaign.name}</h1>
          {campaign.description && <p>{campaign.description}</p>}
          {campaign.maxDiscount > 0 && <strong className="chero__deal">Up to {campaign.maxDiscount}% off</strong>}
        </div>
        <CampaignCountdown target={live ? campaign.endAt : campaign.startAt} label={live ? 'Flash sale ends in' : 'Flash sale starts in'} onEnd={load} />
      </header>

      {!live && (
        <p className="campaign-page__notice" role="note">
          <CalendarClock size={16} aria-hidden="true" />
          <span>
            Sale prices start {new Date(campaign.startAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}. Until then these products cost their regular price.
          </span>
        </p>
      )}

      <div className="campaign-page__toolbar">
        <form
          className="seller-search"
          role="search"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            go({ search: text.trim() });
          }}
        >
          <Search size={16} aria-hidden="true" />
          <input type="search" placeholder="Search this sale" aria-label="Search this sale" value={text} onChange={(e) => setText(e.target.value)} maxLength={80} />
          {search && (
            <button type="button" className="seller-search__clear" aria-label="Clear search" onClick={() => go({ search: '' })}>
              <X size={15} />
            </button>
          )}
        </form>
        <div className="campaign-page__selects">
          <label>
            <span className="sr-only">Category</span>
            <select value={category} onChange={(e) => go({ category: e.target.value })} aria-label="Category">
              <option value="">All categories</option>
              {(products?.categories ?? []).map((c) => (
                <option key={c.slug} value={c.slug}>
                  {categoryName(c.slug)} ({c.count})
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="sr-only">Sort by</span>
            <select value={sort} onChange={(e) => go({ sort: e.target.value })} aria-label="Sort by">
              {SORTS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {error && (
        <p className="form-alert form-alert--tight" role="alert">
          <AlertCircle size={16} aria-hidden="true" /> {error}
        </p>
      )}

      {products && products.products.length === 0 ? (
        <div className="empty-state campaigns-empty">
          <SearchX size={28} aria-hidden="true" />
          <strong>No products match</strong>
          <span>Try another search or category.</span>
          <button type="button" className="btn btn--ghost" onClick={() => go({ search: '', category: '' })}>
            Show all products
          </button>
        </div>
      ) : (
        <>
          <p className="campaign-page__count" aria-live="polite">
            {products ? `${products.total} ${products.total === 1 ? 'product' : 'products'}` : ' '}
          </p>
          <div className={`hcamp__grid campaign-page__grid ${loading ? 'is-loading' : ''}`}>
            {(products?.products ?? []).map((item) => (
              <CampaignProductCard key={item.product.id} item={item} upcoming={!live} />
            ))}
          </div>
          {products && <Pagination page={products.page} pages={products.pages} hrefFor={hrefFor} />}
        </>
      )}
    </div>
  );
}
