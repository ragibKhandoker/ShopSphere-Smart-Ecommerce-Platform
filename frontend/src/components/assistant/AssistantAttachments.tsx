import type { AssistantAttachment, AssistantEligibilityPackage, AssistantOrderSummary, AssistantPackage, AssistantProductCard } from '@shopsphere/shared';
import { BookOpen, CheckCircle2, ChevronRight, CircleSlash, ExternalLink, Package, ShieldCheck, Star, Truck, XCircle } from 'lucide-react';
import { Link } from 'react-router-dom';
import { FULFILLMENT_LABELS, STATUS_LABELS, formatDate, formatDateTime } from '../../utils/orderStatus.ts';

// What the assistant shows under an answer, from the tools it used (docs/AI_TOOL_BASED_ANSWERS.md): product cards,
// a comparison table, reviews, Help Center links, policy facts, orders, parcel tracking and what can be cancelled or
// returned. Everything links to the real page, where the customer acts themselves.

const taka = (n: number) => `৳${n.toLocaleString('en-IN')}`;

const STOCK: Record<AssistantProductCard['stockStatus'], { label: string; tone: string }> = {
  in_stock: { label: 'In stock', tone: 'ok' },
  low_stock: { label: 'Few left', tone: 'warn' },
  out_of_stock: { label: 'Out of stock', tone: 'bad' },
};

const stockOf = (p: AssistantProductCard) =>
  p.availability === 'coming_soon' ? { label: 'Coming soon', tone: 'muted' } : p.availability === 'discontinued' ? { label: 'Discontinued', tone: 'muted' } : STOCK[p.stockStatus];

function ProductCard({ product }: { product: AssistantProductCard }) {
  const stock = stockOf(product);
  return (
    <Link to={`/product/${product.slug}`} className="ai-product">
      <span className="ai-product__media">
        {product.image ? <img src={product.image} alt="" loading="lazy" /> : <Package size={28} aria-hidden="true" />}
        {product.discount > 0 && <span className="ai-product__badge">-{product.discount}%</span>}
      </span>
      <span className="ai-product__body">
        <span className="ai-product__title">{product.title}</span>
        {product.brand && <span className="ai-product__brand">{product.brand}</span>}
        <span className="ai-product__price">
          <strong>{taka(product.price)}</strong>
          {product.oldPrice && <s>{taka(product.oldPrice)}</s>}
        </span>
        <span className="ai-product__meta">
          {product.reviews > 0 ? (
            <span className="ai-product__rating">
              <Star size={12} aria-hidden="true" /> {product.rating.toFixed(1)} <span>({product.reviews})</span>
            </span>
          ) : (
            <span className="ai-product__rating ai-product__rating--none">No ratings yet</span>
          )}
          <span className={`ai-pill ai-pill--${stock.tone}`}>{stock.label}</span>
        </span>
      </span>
    </Link>
  );
}

function Products({ title, products, total }: { title: string; products: AssistantProductCard[]; total: number }) {
  return (
    <section className="ai-card" aria-label={`Products: ${title}`}>
      <div className="ai-products" role="list">
        {products.map((p) => (
          <div role="listitem" key={p.id}>
            <ProductCard product={p} />
          </div>
        ))}
      </div>
      {total > products.length && (
        <Link className="ai-card__more" to={`/shop?search=${encodeURIComponent(title)}`}>
          See all {total} results <ChevronRight size={14} aria-hidden="true" />
        </Link>
      )}
    </section>
  );
}

function Comparison({ products, rows }: { products: AssistantProductCard[]; rows: { label: string; values: string[] }[] }) {
  return (
    <section className="ai-card ai-compare" aria-label="Product comparison">
      <div className="ai-compare__scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">
                <span className="sr-only">Detail</span>
              </th>
              {products.map((p) => (
                <th scope="col" key={p.id}>
                  <Link to={`/product/${p.slug}`} className="ai-compare__product">
                    {p.image && <img src={p.image} alt="" loading="lazy" />}
                    <span>{p.title}</span>
                  </Link>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.label}>
                <th scope="row">{row.label}</th>
                {row.values.map((v, i) => (
                  <td key={i}>{v}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Stars({ value }: { value: number }) {
  return (
    <span className="ai-stars" aria-label={`${value} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} size={12} className={n <= Math.round(value) ? 'is-on' : ''} aria-hidden="true" />
      ))}
    </span>
  );
}

function Reviews({ attachment }: { attachment: Extract<AssistantAttachment, { type: 'reviews' }> }) {
  return (
    <section className="ai-card" aria-label={`Reviews of ${attachment.product.title}`}>
      <header className="ai-card__head">
        <Stars value={attachment.rating} />
        <strong>{attachment.rating.toFixed(1)}</strong>
        <span>
          {attachment.count} review{attachment.count === 1 ? '' : 's'}
        </span>
      </header>
      {attachment.reviews.length === 0 ? (
        <p className="ai-card__empty">No written reviews yet.</p>
      ) : (
        <ul className="ai-reviews">
          {attachment.reviews.map((r, i) => (
            <li key={i}>
              <div className="ai-reviews__top">
                <Stars value={r.rating} />
                <span>{r.name}</span>
                <time dateTime={r.date}>{formatDate(r.date)}</time>
              </div>
              {r.comment && <p>{r.comment}</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function HelpLinks({ articles }: { articles: { title: string; slug: string; excerpt: string }[] }) {
  return (
    <section className="ai-card" aria-label="Help Center articles">
      <ul className="ai-help">
        {articles.map((a) => (
          <li key={a.slug}>
            <Link to={`/help/${a.slug}`}>
              <BookOpen size={16} aria-hidden="true" />
              <span>
                <strong>{a.title}</strong>
                <span>{a.excerpt}</span>
              </span>
              <ChevronRight size={14} aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Policy({ attachment }: { attachment: Extract<AssistantAttachment, { type: 'policy' }> }) {
  return (
    <section className="ai-card" aria-label={attachment.title}>
      <header className="ai-card__head">
        <ShieldCheck size={16} aria-hidden="true" />
        <strong>{attachment.title}</strong>
      </header>
      <dl className="ai-facts">
        {attachment.facts.map((f) => (
          <div key={f.label}>
            <dt>{f.label}</dt>
            <dd>{f.value}</dd>
          </div>
        ))}
      </dl>
      {attachment.link && (
        <Link className="ai-card__more" to={attachment.link}>
          Read the full article <ChevronRight size={14} aria-hidden="true" />
        </Link>
      )}
    </section>
  );
}

function StatusBadge({ status, label }: { status: string; label: string }) {
  return <span className={`ai-status ai-status--${status}`}>{label}</span>;
}

function OrderRow({ order }: { order: AssistantOrderSummary }) {
  return (
    <Link to={`/my-orders/${order.id}`} className="ai-order">
      <span className="ai-order__main">
        <strong>{order.orderNumber}</strong>
        <span>
          {formatDate(order.placedAt)} · {order.itemCount} item{order.itemCount === 1 ? '' : 's'}
        </span>
        {order.items.length > 0 && <span className="ai-order__items">{order.items.join(', ')}</span>}
      </span>
      <span className="ai-order__side">
        <StatusBadge status={order.status} label={STATUS_LABELS[order.status]} />
        <strong>{taka(order.total)}</strong>
      </span>
    </Link>
  );
}

function Timeline({ pkg }: { pkg: AssistantPackage }) {
  return (
    <div className="ai-package">
      <div className="ai-package__head">
        <Truck size={16} aria-hidden="true" />
        <strong>{pkg.shopName}</strong>
        <StatusBadge status={pkg.status} label={FULFILLMENT_LABELS[pkg.status]} />
      </div>
      {pkg.shipment && (pkg.shipment.courier || pkg.shipment.trackingNumber || pkg.shipment.estimatedDelivery) && (
        <p className="ai-package__ship">
          {pkg.shipment.courier && <span>{pkg.shipment.courier}</span>}
          {pkg.shipment.trackingNumber && <span>Tracking: {pkg.shipment.trackingNumber}</span>}
          {pkg.shipment.estimatedDelivery && <span>Expected: {formatDate(pkg.shipment.estimatedDelivery)}</span>}
          {pkg.shipment.trackingUrl && /^https:\/\//i.test(pkg.shipment.trackingUrl) && (
            <a href={pkg.shipment.trackingUrl} target="_blank" rel="noopener noreferrer nofollow">
              Courier page <ExternalLink size={12} aria-hidden="true" />
            </a>
          )}
        </p>
      )}
      {pkg.steps.length > 0 && (
        <ol className="ai-timeline">
          {pkg.steps.map((s, i) => (
            <li key={i} className={i === pkg.steps.length - 1 ? 'is-current' : ''}>
              <span>{FULFILLMENT_LABELS[s.status]}</span>
              <time dateTime={s.at}>{formatDateTime(s.at)}</time>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

const OPTION: Record<AssistantEligibilityPackage['option'], { label: string; icon: typeof CheckCircle2; tone: string }> = {
  cancel: { label: 'You can cancel', icon: CheckCircle2, tone: 'ok' },
  return: { label: 'You can return', icon: CheckCircle2, tone: 'ok' },
  request: { label: 'Ask the shop', icon: CircleSlash, tone: 'warn' },
  none: { label: 'Not possible', icon: XCircle, tone: 'bad' },
};

function Eligibility({ attachment }: { attachment: Extract<AssistantAttachment, { type: 'eligibility' }> }) {
  const action = attachment.kind === 'cancel' ? 'Cancel on the order page' : 'Return items on the order page';
  return (
    <section className="ai-card" aria-label={`${attachment.kind === 'cancel' ? 'Cancellation' : 'Return'} options for ${attachment.orderNumber}`}>
      <header className="ai-card__head">
        <Package size={16} aria-hidden="true" />
        <strong>{attachment.orderNumber}</strong>
        <span>{attachment.kind === 'cancel' ? 'Cancellation' : 'Returns'}</span>
      </header>
      <ul className="ai-eligibility">
        {attachment.packages.map((p, i) => {
          const option = OPTION[p.option];
          const Icon = option.icon;
          return (
            <li key={i}>
              <span className={`ai-eligibility__option ai-pill--${option.tone}`}>
                <Icon size={14} aria-hidden="true" /> {option.label}
              </span>
              <span className="ai-eligibility__shop">
                {p.shopName} · {FULFILLMENT_LABELS[p.status]}
              </span>
              <span className="ai-eligibility__reason">{p.reason}</span>
            </li>
          );
        })}
      </ul>
      <Link className={`ai-card__action${attachment.eligible ? '' : ' is-quiet'}`} to={`/my-orders/${attachment.orderId}`}>
        {attachment.eligible ? action : 'Open the order'} <ChevronRight size={14} aria-hidden="true" />
      </Link>
      <p className="ai-card__note">The assistant only checks. Nothing is cancelled or returned until you confirm it on the order page.</p>
    </section>
  );
}

export default function AssistantAttachments({ attachments }: { attachments: AssistantAttachment[] }) {
  if (!attachments.length) return null;
  return (
    <div className="ai-attachments">
      {attachments.map((a, i) => {
        switch (a.type) {
          case 'products':
            return <Products key={i} title={a.title} products={a.products} total={a.total} />;
          case 'comparison':
            return <Comparison key={i} products={a.products} rows={a.rows} />;
          case 'reviews':
            return <Reviews key={i} attachment={a} />;
          case 'help_articles':
            return <HelpLinks key={i} articles={a.articles} />;
          case 'policy':
            return <Policy key={i} attachment={a} />;
          case 'orders':
            return (
              <section key={i} className="ai-card" aria-label="Your orders">
                {a.orders.length === 0 ? (
                  <p className="ai-card__empty">No orders found.</p>
                ) : (
                  <div className="ai-orders">
                    {a.orders.map((o) => (
                      <OrderRow key={o.id} order={o} />
                    ))}
                  </div>
                )}
                {a.total > a.orders.length && (
                  <Link className="ai-card__more" to="/my-orders">
                    All {a.total} orders <ChevronRight size={14} aria-hidden="true" />
                  </Link>
                )}
              </section>
            );
          case 'order':
            return (
              <section key={i} className="ai-card" aria-label={`Order ${a.order.orderNumber}`}>
                <OrderRow order={a.order} />
                <p className="ai-card__sub">
                  {a.order.paymentMethod} · payment {a.order.paymentStatus}
                </p>
                {a.order.packages.map((p, j) => (
                  <div key={j} className="ai-package ai-package--compact">
                    <div className="ai-package__head">
                      <Truck size={14} aria-hidden="true" />
                      <span>{p.shopName}</span>
                      <StatusBadge status={p.status} label={FULFILLMENT_LABELS[p.status]} />
                    </div>
                  </div>
                ))}
              </section>
            );
          case 'tracking':
            return (
              <section key={i} className="ai-card" aria-label={`Tracking for ${a.orderNumber}`}>
                <header className="ai-card__head">
                  <Package size={16} aria-hidden="true" />
                  <strong>{a.orderNumber}</strong>
                  <StatusBadge status={a.status} label={STATUS_LABELS[a.status]} />
                </header>
                {a.packages.map((p, j) => (
                  <Timeline key={j} pkg={p} />
                ))}
                <Link className="ai-card__more" to={`/my-orders/${a.orderId}`}>
                  Open the order <ChevronRight size={14} aria-hidden="true" />
                </Link>
              </section>
            );
          case 'eligibility':
            return <Eligibility key={i} attachment={a} />;
          default:
            return null;
        }
      })}
    </div>
  );
}
