import { BadgeCheck, Minus, Plus, Store } from 'lucide-react';
import { Fragment, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { notFoundSeo, productSeo } from '../../seo/pages.mjs';
import { api } from '../api/client.ts';
import { homepageApi } from '../api/homepageApi.ts';
import ProductGallery from '../components/product/ProductGallery.jsx';
import ProductQuestions from '../components/questions/ProductQuestions.tsx';
import ProductCampaignBox from '../components/campaigns/ProductCampaignBox.tsx';
import ProductRecommendations from '../components/recommendations/ProductRecommendations.tsx';
import ShareProductButton from '../components/product/ShareProductButton.tsx';
import Rating from '../components/product/Rating.jsx';
import NotifyMeButton from '../components/stock/NotifyMeButton.tsx';
import WishlistButton from '../components/wishlist/WishlistButton.tsx';
import { site } from '../config/seo.ts';
import { useAuth } from '../context/AuthContext.jsx';
import { useShop } from '../context/ShopContext.tsx';
import { useStockNotify } from '../context/StockNotifyContext.tsx';
import useApi from '../hooks/useApi.js';
import useSeo from '../hooks/useSeo.ts';
import { notOrderable } from '../utils/availability.ts';
import { brandUrl } from '../utils/brands.ts';
import { mostOf } from '../utils/cart.ts';
import { categoryUrl } from '../utils/categories.ts';
import { formatPrice } from '../utils/format.js';
import { productPath, shorten } from '../utils/productShare.ts';
import { storeUrl } from '../utils/stores.ts';
import { viewSource } from '../utils/viewSource.ts';
import ChatWithSellerButton from '../components/chat/ChatWithSellerButton.tsx';
import ErrorBoundary from '../components/monitoring/ErrorBoundary.tsx';
import { trackStep } from '../monitoring/sentry.ts';


// One product: photo, price, add to cart, description and highlights, then related items.
// Data comes from GET /api/v1/products/:id. The address has the product's id or, in shared links, its slug.
export default function ProductPage() {
  const { id: ref } = useParams();
  const { addToCart, setCartOpen } = useShop();
  const { initializing, user } = useAuth();
  const { isBack, isWaiting, forget } = useStockNotify();
  const [qty, setQty] = useState(1);

  // Goes up when a flash sale on this product ends while the page is open: the product is loaded again.
  const [version, setVersion] = useState(0);
  const { data: product, loading, error, missing } = useApi(() => api.getProduct(ref), [ref, version]);
  const id = product?.id ?? ref;

  // "Notify me" was pressed, but the product turned out to be back: show it as it is now.
  const back = isBack(id);
  useEffect(() => {
    if (!back) return;
    setVersion((v) => v + 1);
    forget(id);
  }, [back, forget, id]);

  // In stock again: should it sell out later, the button asks anew.
  const buyable = product?.stock > 0 ? product.id : null;
  useEffect(() => {
    if (buyable) forget(buyable);
  }, [buyable, forget]);

  useEffect(() => {
    setQty(1);
  }, [ref]);

  // A view, for Trending, For You and the shop's analytics, with the kind of page it was opened from (only with
  // analytics consent; repeats within half an hour aren't counted). After the sign-in is restored, so an account's
  // view isn't counted as a guest's.
  const viewed = product?.id;
  useEffect(() => {
    if (viewed && !initializing) homepageApi.track(viewed, 'view', viewSource());
  }, [viewed, initializing]);
  // The trail sent with an error report, if one follows (docs/MONITORING.md): the id only.
  useEffect(() => {
    if (viewed) trackStep('product', 'Viewed a product', { productId: viewed });
  }, [viewed]);

  // Crawlers and social networks get the same from the server (docs/SEO.md). Not the previous product's while this one loads.
  useSeo(product && (product.id === ref || product.slug === ref) ? productSeo(site, product) : missing ? notFoundSeo(site, 'Product') : null);

  // Also covers moving from one product to another: never show the previous one.
  if (loading && product?.id !== ref && product?.slug !== ref) return <ProductSkeleton />;

  if (error || !product) {
    return (
      <div className="container empty-state not-found">
        <h1>Product not found</h1>
        <p>This product may have been removed or the link is incorrect.</p>
        <Link to="/shop" className="btn btn--primary">
          Back to shop
        </Link>
      </div>
    );
  }

  // Main category first; empty when the product's category is hidden.
  const categoryPath = product.categoryPath ?? [];
  const category = categoryPath.at(-1);
  // A brand without a page of its own: everything the search finds for its name.
  const brandLink = product.brandPage ? brandUrl(product.brandPage.slug) : `/shop?q=${encodeURIComponent(product.brand)}`;
  const blocked = notOrderable(product);
  const inStock = product.stock > 0 && !blocked;
  const lowStock = inStock && product.stock <= 10;
  const saving = product.oldPrice > product.price ? product.oldPrice - product.price : 0;
  const maxQty = mostOf(product.stock) || 1;

  const onAdd = () => {
    addToCart(product, qty);
  };
  const onBuyNow = () => {
    addToCart(product, qty);
    setCartOpen(true);
  };

  return (
    <div className="container pdp">
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link to="/">Home</Link>
        <span aria-hidden="true">/</span>
        <Link to="/shop">Shop</Link>
        <span aria-hidden="true">/</span>
        {categoryPath.map((c) => (
          <Fragment key={c.id}>
            <Link to={categoryUrl(c)}>{c.name}</Link>
            <span aria-hidden="true">/</span>
          </Fragment>
        ))}
        <span className="pdp__crumb">{product.title}</span>
      </nav>

      <div className="pdp__main">
        <ProductGallery image={product.image} images={product.images} title={product.title}>
          <div className="product-card__badges">
            {product.campaign && !product.campaign.soldOut && <span className="tag tag--flash">Flash Sale</span>}
            {product.discount > 0 && <span className="tag tag--sale">-{product.discount}%</span>}
            {product.isNewArrival && <span className="tag tag--new">New</span>}
            {product.isBestSeller && <span className="tag tag--hot">Best Seller</span>}
          </div>
        </ProductGallery>

        <div className="pdp__info">
          <div className="pdp__top">
            {product.brand && (
              <Link to={brandLink} className="pdp__brand">
                {product.brand}
              </Link>
            )}
            <ShareProductButton key={product.id} product={product} />
          </div>
          <h1 className="pdp__title">{product.title}</h1>

          <div className="pdp__meta">
            <Rating value={product.rating} />
            <span>{product.rating.toFixed(1)}</span>
            <span aria-hidden="true">·</span>
            <span>{product.reviews.toLocaleString('en-IN')} reviews</span>
            <span aria-hidden="true">·</span>
            <span>{product.sold.toLocaleString('en-IN')} sold</span>
          </div>

          <div className="pdp__price">
            <strong>{formatPrice(product.price)}</strong>
            {saving > 0 && (
              <>
                <del>{formatPrice(product.oldPrice)}</del>
                <span className="pdp__save">You save {formatPrice(saving)}</span>
              </>
            )}
          </div>

          {product.campaign && <ProductCampaignBox campaign={product.campaign} onEnd={() => setVersion((v) => v + 1)} />}

          <p className={`pdp__stock ${inStock ? (lowStock ? 'is-low' : 'is-in') : 'is-out'}`}>
            {inStock ? (lowStock ? `Only ${product.stock} left in stock` : 'In stock') : (blocked ?? 'Out of stock')}
          </p>

          {/* Marketplace products name their shop; only approved shops' products are shown at all. */}
          <p className="pdp__seller">
            <Store size={16} aria-hidden="true" />
            Sold by{' '}
            {product.seller ? (
              <Link to={storeUrl(product.seller.slug)} className="pdp__store">
                {product.seller.shopName}
              </Link>
            ) : (
              <strong>ShopSphere</strong>
            )}
            <span className="pdp__seller-badge">
              <BadgeCheck size={14} aria-hidden="true" /> {product.seller ? 'Verified seller' : 'Official store'}
            </span>
          </p>

          {product.seller && (
            <div className="pdp__chat">
              <span>Questions about this product?</span>
              <ChatWithSellerButton productId={product.id} className="btn btn--ghost btn--sm" />
            </div>
          )}

          {product.description && <p className="pdp__lead">{product.description}</p>}

          {/* Sold out: an email when it is back, in the place of the buy buttons. */}
          {product.stock <= 0 && !blocked ? (
            <>
              <div className="pdp__buy pdp__buy--notify">
                <NotifyMeButton product={product} className="btn btn--primary btn--lg" />
                <WishlistButton product={product} className="pdp__wish" size={20} />
              </div>
              <p className="pdp__notify" role="status">
                {isWaiting(product.id) ? (
                  <>
                    We’ll email you as soon as this product is back in stock.{' '}
                    {user && user.role !== 'admin' && <Link to="/account/stock-notifications">Manage notifications</Link>}
                  </>
                ) : (
                  'This product is sold out right now. We can send you one email when it’s back.'
                )}
              </p>
            </>
          ) : (
            <div className="pdp__buy">
              <div className="qty" role="group" aria-label="Quantity">
                <button
                  type="button"
                  onClick={() => setQty((q) => Math.max(1, q - 1))}
                  disabled={qty <= 1}
                  aria-label="Decrease quantity"
                >
                  <Minus size={16} />
                </button>
                <span aria-live="polite">{qty}</span>
                <button
                  type="button"
                  onClick={() => setQty((q) => Math.min(maxQty, q + 1))}
                  disabled={qty >= maxQty}
                  aria-label="Increase quantity"
                >
                  <Plus size={16} />
                </button>
              </div>
              <button type="button" className="btn btn--primary btn--lg" onClick={onAdd} disabled={!inStock}>
                Add to cart
              </button>
              <button type="button" className="btn btn--accent btn--lg" onClick={onBuyNow} disabled={!inStock}>
                Buy now
              </button>
              <WishlistButton product={product} className="pdp__wish" size={20} />
            </div>
          )}

          <ul className="pdp__service">
            <li>
              <strong>Delivery</strong>
              <span>1 to 2 days inside Dhaka, 3 to 5 days elsewhere in Bangladesh.</span>
            </li>
            <li>
              <strong>Payment</strong>
              <span>Cash on delivery, bKash, Nagad or card. 0% EMI on major cards.</span>
            </li>
            <li>
              <strong>Returns</strong>
              <span>Return within 7 days if the item is unused and in its original box.</span>
            </li>
          </ul>
        </div>
      </div>

      <section className={`pdp__details ${product.highlights?.length ? '' : 'pdp__details--single'}`}>
        {product.highlights?.length > 0 && (
          <div className="pdp__about">
            <h2>Highlights</h2>
            <ul className="pdp__highlights">
              {[...new Set(product.highlights)].map((h) => (
                <li key={h}>{h}</li>
              ))}
            </ul>
          </div>
        )}

        <div className="pdp__specs">
          <h2>Product information</h2>
          <dl>
            {product.brand && (
              <div>
                <dt>Brand</dt>
                <dd>
                  <Link to={brandLink}>{product.brand}</Link>
                </dd>
              </div>
            )}
            {category && (
              <div>
                <dt>Category</dt>
                <dd>
                  <Link to={categoryUrl(category)}>{categoryPath.map((c) => c.name).join(' › ')}</Link>
                </dd>
              </div>
            )}
            <div>
              <dt>Sold by</dt>
              <dd>{product.seller ? <Link to={storeUrl(product.seller.slug)}>{product.seller.shopName}</Link> : 'ShopSphere'}</dd>
            </div>
            <div>
              <dt>Availability</dt>
              <dd>{inStock ? `${product.stock} in stock` : (blocked ?? 'Out of stock')}</dd>
            </div>
            <div>
              <dt>Rating</dt>
              <dd>
                {product.rating.toFixed(1)} out of 5 ({product.reviews.toLocaleString('en-IN')})
              </dd>
            </div>
            <div>
              <dt>Product code</dt>
              <dd className="pdp__sku">{product.id.slice(-8).toUpperCase()}</dd>
            </div>
          </dl>
        </div>
      </section>

      {/* Questions & Answers: customers ask, the seller answers in public (docs/PRODUCT_QA.md). */}
      {/* Each extra section has its own error boundary: one that breaks never hides the product itself. */}
      <ErrorBoundary area="product questions" resetKey={product.id}>
        <ProductQuestions productId={product.id} productTitle={product.title} />
      </ErrorBoundary>

      {/* Frequently Bought Together, Similar Products, Customers Also Bought (docs/RECOMMENDATIONS.md). */}
      <ErrorBoundary area="product recommendations" resetKey={product.id} fallback={null}>
        <ProductRecommendations product={product} category={category} />
      </ErrorBoundary>
    </div>
  );
}

function ProductSkeleton() {
  return (
    <div className="container pdp" aria-busy="true" aria-label="Loading product">
      <div className="pdp__main">
        <div className="pdp__gallery skeleton" />
        <div className="pdp__info">
          <span className="skeleton pdp__sk pdp__sk--sm" />
          <span className="skeleton pdp__sk pdp__sk--lg" />
          <span className="skeleton pdp__sk" />
          <span className="skeleton pdp__sk pdp__sk--md" />
          <span className="skeleton pdp__sk pdp__sk--block" />
        </div>
      </div>
    </div>
  );
}
