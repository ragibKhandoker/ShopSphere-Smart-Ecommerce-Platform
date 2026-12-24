import { AlertCircle, BellRing, CalendarDays, CheckCircle2, Clock3, ImageOff, Loader2, ShoppingBag, XCircle } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { stockNotificationApi } from '../../api/stockNotificationApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import ConfirmDialog from '../../components/common/ConfirmDialog.tsx';
import Pagination from '../../components/common/Pagination.tsx';
import NotifyMeButton from '../../components/stock/NotifyMeButton.tsx';
import { STATUS_LABELS as OFF_SHELF } from '../../components/wishlist/WishlistProductCard.tsx';
import { useShop } from '../../context/ShopContext.tsx';
import { useStockNotify } from '../../context/StockNotifyContext.tsx';
import type { StockNotification, StockNotificationStatus } from '../../types/stockNotification.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { formatPrice } from '../../utils/format.js';
import { fixedImg } from '../../utils/image.js';
import { formatDate } from '../../utils/orderStatus.ts';

type Page = Awaited<ReturnType<typeof stockNotificationApi.mine>>;

const STATUS: Record<StockNotificationStatus, [label: string, icon: typeof Clock3]> = {
  pending: ['Waiting for Stock', Clock3],
  notified: ['Notified', CheckCircle2],
  cancelled: ['Cancelled', XCircle],
};

// /account/stock-notifications: the sold-out products the customer asked to hear about
// (docs/STOCK_NOTIFICATIONS.md), with what became of each request.
export default function StockNotificationsPage() {
  const { forget, version } = useStockNotify();
  const { notify } = useShop();
  const [params] = useSearchParams();
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1);
  const [data, setData] = useState<Page | null>(null);
  const [error, setError] = useState('');
  const [cancelling, setCancelling] = useState<StockNotification | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    document.title = 'Stock notifications | ShopSphere';
    return () => {
      document.title = 'ShopSphere | Online Shopping in Bangladesh';
    };
  }, []);

  const load = useCallback(() => {
    setError('');
    return stockNotificationApi
      .mine({ page, limit: 10 })
      .then(setData)
      .catch((err) => setError(readApiError(err).message));
  }, [page]);

  // `version`: asked for a product again from this page.
  useEffect(() => {
    load();
  }, [load, version]);

  const cancel = async () => {
    if (!cancelling) return;
    setBusy(true);
    try {
      const { message, subscription } = await stockNotificationApi.cancel(cancelling.id);
      setData((d) => d && { ...d, subscriptions: d.subscriptions.map((s) => (s.id === subscription.id ? subscription : s)) });
      if (cancelling.product.id) forget(cancelling.product.id);
      notify(message);
    } catch (err) {
      notify(readApiError(err).message, { title: 'Couldn’t cancel it', variant: 'error' });
      load(); // e.g. the email went out a moment ago
    } finally {
      setBusy(false);
      setCancelling(null);
    }
  };

  return (
    <AccountPanel title="Stock notifications" description="Sold-out products you asked about. We email you once when they’re back.">
      {error ? (
        <EmptyState
          icon={<AlertCircle size={26} />}
          title="Couldn’t load your notifications"
          action={
            <button type="button" className="btn btn--ghost" onClick={load}>
              Try again
            </button>
          }
        >
          {error}
        </EmptyState>
      ) : !data ? (
        <div className="so-skeleton" aria-busy="true" aria-label="Loading your stock notifications">
          {[0, 1, 2].map((i) => (
            <span key={i} className="skeleton" />
          ))}
        </div>
      ) : data.subscriptions.length === 0 ? (
        <EmptyState
          icon={<BellRing size={26} />}
          title={data.total ? 'Nothing on this page' : 'No stock notifications yet'}
          action={
            <Link to={data.total ? '/account/stock-notifications' : '/shop'} className="btn btn--primary">
              {data.total ? 'First page' : 'Browse products'}
            </Link>
          }
        >
          When something you like is sold out, press “Notify Me When Available” and we’ll email you as soon as it’s back.
        </EmptyState>
      ) : (
        <>
          <ul className="stock-list">
            {data.subscriptions.map((s) => (
              <SubscriptionRow key={s.id} item={s} onCancel={() => setCancelling(s)} busy={busy && cancelling?.id === s.id} />
            ))}
          </ul>
          <Pagination page={data.page} pages={data.pages} hrefFor={(p) => `/account/stock-notifications${p > 1 ? `?page=${p}` : ''}`} />
        </>
      )}
      <ConfirmDialog
        open={Boolean(cancelling)}
        title="Cancel this notification?"
        message={cancelling ? `We won’t email you when “${cancelling.product.title}” is back in stock.` : ''}
        confirmLabel="Yes, cancel it"
        cancelLabel="Keep it"
        busy={busy}
        onConfirm={cancel}
        onCancel={() => setCancelling(null)}
      />
    </AccountPanel>
  );
}

function SubscriptionRow({ item, onCancel, busy }: { item: StockNotification; onCancel: () => void; busy: boolean }) {
  const { product, status } = item;
  const [label, Icon] = STATUS[status];
  const url = product.id ? `/product/${product.id}` : '';
  const photo = product.image ? (
    <img {...fixedImg(product.image, 84)} alt="" loading="lazy" />
  ) : (
    <span className="stock-row__noimg" aria-hidden="true">
      <ImageOff size={22} />
    </span>
  );
  const inStock = product.status === 'available';

  return (
    <li className="stock-row">
      {url ? (
        <Link to={url} className="stock-row__photo" tabIndex={-1} aria-hidden="true">
          {photo}
        </Link>
      ) : (
        <span className="stock-row__photo">{photo}</span>
      )}
      <div className="stock-row__info">
        {product.brand && <small>{product.brand}</small>}
        <h3>{url ? <Link to={url}>{product.title}</Link> : product.title}</h3>
        <p className="stock-row__price">
          {product.price !== null && <strong>{formatPrice(product.price)}</strong>}
          <span className={`stock-tag ${inStock ? 'stock-tag--in' : 'stock-tag--out'}`}>{product.status === 'available' ? 'In stock' : OFF_SHELF[product.status]}</span>
        </p>
        <p className="stock-row__date">
          <CalendarDays size={13} aria-hidden="true" /> Subscribed {formatDate(item.createdAt)}
          {item.notifiedAt && <> · Emailed {formatDate(item.notifiedAt)}</>}
        </p>
      </div>
      <div className="stock-row__side">
        <span className={`stock-status stock-status--${status}`}>
          <Icon size={13} aria-hidden="true" /> {label}
        </span>
        <div className="stock-row__actions">
          {inStock && url && (
            <Link to={url} className="btn btn--primary btn--sm">
              <ShoppingBag size={15} aria-hidden="true" /> Shop now
            </Link>
          )}
          {status === 'pending' ? (
            <button type="button" className="btn btn--ghost btn--sm" onClick={onCancel} disabled={busy} aria-label={`Cancel the notification for ${product.title}`}>
              {busy && <Loader2 size={15} className="spin" />} Cancel
            </button>
          ) : (
            product.status === 'out_of_stock' &&
            product.id && <NotifyMeButton product={{ ...product, id: product.id }} className="btn btn--ghost btn--sm" iconSize={15} compact />
          )}
        </div>
      </div>
    </li>
  );
}
