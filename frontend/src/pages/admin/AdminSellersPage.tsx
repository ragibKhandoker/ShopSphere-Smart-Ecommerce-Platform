import { AlertCircle, BadgePercent, Ban, CheckCircle2, ChevronLeft, ChevronRight, Mail, Phone, RefreshCw, Search, Store, X } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { adminApi } from '../../api/adminApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import Avatar from '../../components/account/Avatar.tsx';
import CommissionSettingsCard, { parseRate } from '../../components/admin/CommissionSettingsCard.tsx';
import ConfirmDialog from '../../components/common/ConfirmDialog.tsx';
import { SellerStatusPill } from '../../components/seller/SellerStatusBanner.tsx';
import { useShop } from '../../context/ShopContext.tsx';
import type { SellerStatus } from '../../types/account.ts';
import type { CommissionSettings } from '../../types/analytics.ts';
import type { SellerApplication, SellerCounts } from '../../types/seller.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { formatDate } from '../../utils/orderStatus.ts';
import { storeUrl } from '../../utils/stores.ts';

const TABS: { value: SellerStatus; label: string }[] = [
  { value: 'pending', label: 'Waiting for review' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
];

type Action = { seller: SellerApplication; status: 'approved' | 'rejected' } | null;

// /admin/sellers: approve new shops (their products go on sale) or reject them with a
// reason the seller sees. Rejecting an approved shop takes its products off sale.
export default function AdminSellersPage() {
  const { notify } = useShop();
  const [tab, setTab] = useState<SellerStatus>('pending');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [data, setData] = useState<{ sellers: SellerApplication[]; pages: number; total: number; counts: SellerCounts } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [action, setAction] = useState<Action>(null);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState('');
  const [busy, setBusy] = useState(false);
  const [commission, setCommission] = useState<CommissionSettings | null>(null);
  const [commissionError, setCommissionError] = useState('');
  const [rateFor, setRateFor] = useState<SellerApplication | null>(null);
  const [rateText, setRateText] = useState('');
  const [ownRate, setOwnRate] = useState(false);
  const [rateError, setRateError] = useState('');

  const loadCommission = useCallback(async () => {
    setCommissionError('');
    try {
      setCommission((await adminApi.commission()).commission);
    } catch (err) {
      setCommissionError(readApiError(err).message);
    }
  }, []);
  useEffect(() => {
    loadCommission();
  }, [loadCommission]);

  const savePlatformRate = async (rate: number) => {
    try {
      setCommission((await adminApi.updateCommission(rate)).commission);
      notify(`New orders now record a ${rate}% platform fee. Orders already placed keep theirs.`, { title: 'Commission updated' });
      return true;
    } catch (err) {
      notify(readApiError(err).message, { title: 'Couldn’t update the commission', variant: 'error' });
      return false;
    }
  };

  const openRate = (seller: SellerApplication) => {
    setRateFor(seller);
    setOwnRate(seller.commissionRate !== null);
    setRateText(String(seller.commissionRate ?? commission?.platformRate ?? 0));
    setRateError('');
  };

  const saveSellerRate = async () => {
    if (!rateFor) return;
    const rate = ownRate ? parseRate(rateText) : null;
    if (typeof rate === 'string') {
      setRateError(rate);
      return;
    }
    setBusy(true);
    try {
      const res = await adminApi.setSellerCommission(rateFor.id, rate);
      notify(res.message, { title: 'Commission updated' });
      setRateFor(null);
      load();
      loadCommission();
    } catch (err) {
      const { message, fields } = readApiError(err);
      if (fields.rate) setRateError(fields.rate);
      else notify(message, { title: 'Couldn’t update the commission', variant: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await adminApi.sellers({ status: tab, search: query, page }));
    } catch (err) {
      setError(readApiError(err).message);
    } finally {
      setLoading(false);
    }
  }, [tab, query, page]);

  useEffect(() => {
    document.title = 'Sellers | ShopSphere admin';
    load();
  }, [load]);

  const open = (seller: SellerApplication, status: 'approved' | 'rejected') => {
    setAction({ seller, status });
    setReason('');
    setReasonError('');
  };

  const confirm = async () => {
    if (!action) return;
    const why = reason.trim();
    if (action.status === 'rejected' && why.length < 5) {
      setReasonError('Tell the seller why (at least 5 characters).');
      return;
    }
    setBusy(true);
    try {
      const res = await adminApi.reviewSeller(action.seller.id, action.status, why);
      notify(res.message, { title: action.status === 'approved' ? 'Seller approved' : 'Seller rejected' });
      setAction(null);
      load();
    } catch (err) {
      const { message, fields } = readApiError(err);
      if (fields.reason) setReasonError(fields.reason);
      else notify(message, { title: 'Couldn’t update the seller', variant: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const onSearch = (e: FormEvent) => {
    e.preventDefault();
    setPage(1);
    setQuery(search.trim());
  };

  const shop = action?.seller.seller.shopName ?? '';

  return (
    <div className="acc-stack">
      <CommissionSettingsCard settings={commission} error={commissionError} onRetry={loadCommission} onSave={savePlatformRate} />
      <AccountPanel
        title="Sellers"
        description="Review new shops before their products go on sale."
        action={
          <button type="button" className="btn btn--ghost btn--sm" onClick={load} disabled={loading}>
            <RefreshCw size={15} className={loading ? 'spin' : ''} aria-hidden="true" /> Refresh
          </button>
        }
      >
        <div className="seller-toolbar">
          <div className="admin-filters" role="tablist" aria-label="Filter sellers">
            {TABS.map((t) => (
              <button
                key={t.value}
                type="button"
                role="tab"
                aria-selected={tab === t.value}
                className={tab === t.value ? 'is-active' : ''}
                onClick={() => {
                  setTab(t.value);
                  setPage(1);
                }}
              >
                {t.label}
                <span>{data?.counts[t.value] ?? 0}</span>
              </button>
            ))}
          </div>
          <form className="seller-search" onSubmit={onSearch} role="search">
            <Search size={16} aria-hidden="true" />
            <input
              type="search"
              placeholder="Shop, name or email"
              aria-label="Search sellers"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              maxLength={80}
            />
            {query && (
              <button
                type="button"
                className="seller-search__clear"
                aria-label="Clear search"
                onClick={() => {
                  setSearch('');
                  setQuery('');
                  setPage(1);
                }}
              >
                <X size={15} />
              </button>
            )}
          </form>
        </div>

        {error ? (
          <EmptyState
            icon={<AlertCircle size={26} />}
            title="Couldn’t load sellers"
            action={
              <button type="button" className="btn btn--ghost" onClick={load}>
                Try again
              </button>
            }
          >
            {error}
          </EmptyState>
        ) : !data ? (
          <div className="acc-skeleton-lines" aria-hidden="true">
            <span className="skeleton" />
            <span className="skeleton" />
            <span className="skeleton" />
          </div>
        ) : data.sellers.length === 0 ? (
          <EmptyState icon={<Store size={26} />} title={query ? 'No matching sellers' : tab === 'pending' ? 'All caught up' : `No ${tab} sellers`}>
            {query ? 'Try another search.' : tab === 'pending' ? 'There are no seller applications waiting for review.' : 'Sellers will be listed here after review.'}
          </EmptyState>
        ) : (
          <>
            <ul className={`seller-apps ${loading ? 'is-loading' : ''}`}>
              {data.sellers.map((s) => (
                <li key={s.id} className="seller-app">
                  <div className="seller-app__shop">
                    <span className="seller-hero__logo seller-hero__logo--sm" aria-hidden="true">
                      {s.seller.shopName.slice(0, 1).toUpperCase()}
                    </span>
                    <div>
                      <strong>{s.seller.shopName}</strong>
                      <small>
                        <span>{s.seller.businessType === 'company' ? 'Registered business' : 'Individual'}</span>
                        <span>Applied {formatDate(s.seller.appliedAt)}</span>
                        <span>
                          {s.products} product{s.products === 1 ? '' : 's'}
                        </span>
                        {s.seller.status === 'approved' && (
                          <span>
                            Commission {s.commissionRate !== null ? `${s.commissionRate}% (own rate)` : commission ? `${commission.platformRate}% (platform)` : 'platform rate'}
                          </span>
                        )}
                      </small>
                    </div>
                    <SellerStatusPill status={s.seller.status} />
                  </div>

                  <div className="seller-app__owner">
                    <Avatar user={{ name: s.name, avatar: s.avatar }} size={36} />
                    <div>
                      <strong>{s.name}</strong>
                      <span>
                        <Mail size={13} aria-hidden="true" /> <a href={`mailto:${s.email}`}>{s.email}</a>
                      </span>
                      {s.phone && (
                        <span>
                          <Phone size={13} aria-hidden="true" /> <a href={`tel:${s.phone}`}>{s.phone}</a>
                        </span>
                      )}
                    </div>
                  </div>

                  {s.seller.description && <p className="seller-app__about">“{s.seller.description}”</p>}
                  {s.seller.status === 'rejected' && s.seller.statusReason && (
                    <p className="seller-app__reason">
                      <Ban size={14} aria-hidden="true" /> Rejected: {s.seller.statusReason}
                    </p>
                  )}

                  <div className="seller-app__actions">
                    {s.seller.status === 'approved' && (
                      <Link to={storeUrl(s.seller.slug)} className="btn btn--ghost btn--sm">
                        <Store size={15} aria-hidden="true" /> View store
                      </Link>
                    )}
                    {s.seller.status === 'approved' && (
                      <button type="button" className="btn btn--ghost btn--sm" onClick={() => openRate(s)}>
                        <BadgePercent size={15} aria-hidden="true" /> Commission
                      </button>
                    )}
                    {s.seller.status !== 'approved' && (
                      <button type="button" className="btn btn--primary btn--sm" onClick={() => open(s, 'approved')}>
                        <CheckCircle2 size={15} aria-hidden="true" /> Approve
                      </button>
                    )}
                    {s.seller.status !== 'rejected' && (
                      <button type="button" className="btn btn--ghost btn--sm admin-table__cancel" onClick={() => open(s, 'rejected')}>
                        <Ban size={15} aria-hidden="true" /> {s.seller.status === 'approved' ? 'Suspend' : 'Reject'}
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>

            {data.pages > 1 && (
              <div className="admin-pager">
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => setPage((p) => p - 1)} disabled={page <= 1 || loading}>
                  <ChevronLeft size={15} /> Previous
                </button>
                <span>
                  Page {page} of {data.pages}
                </span>
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => setPage((p) => p + 1)} disabled={page >= data.pages || loading}>
                  Next <ChevronRight size={15} />
                </button>
              </div>
            )}
          </>
        )}

        <ConfirmDialog
          open={Boolean(action)}
          tone={action?.status === 'approved' ? 'primary' : 'danger'}
          title={action?.status === 'approved' ? `Approve ${shop}?` : action?.seller.seller.status === 'approved' ? `Suspend ${shop}?` : `Reject ${shop}?`}
          message={
            action?.status === 'approved'
              ? 'The seller can start listing products, and any products they already have go on sale.'
              : 'The seller can’t list products and their products are taken off sale. They’ll see your reason and can update their details to apply again.'
          }
          confirmLabel={action?.status === 'approved' ? 'Approve seller' : action?.seller.seller.status === 'approved' ? 'Suspend seller' : 'Reject seller'}
          busy={busy}
          onConfirm={confirm}
          onCancel={() => !busy && setAction(null)}
        >
          {action?.status === 'rejected' && (
            <label className="pf-field confirm-dialog__field">
              <span className="pf-field__label">Reason (the seller will see this)</span>
              <textarea
                rows={3}
                maxLength={300}
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  setReasonError('');
                }}
                placeholder="e.g. Please add your trade licence number to your shop details."
              />
              {reasonError && <span className="field__error">{reasonError}</span>}
            </label>
          )}
        </ConfirmDialog>

        <ConfirmDialog
          open={Boolean(rateFor)}
          tone="primary"
          title={`Commission for ${rateFor?.seller.shopName ?? ''}`}
          message="The rate new orders of this shop record as the platform fee. Orders already placed keep the rate they were placed with."
          confirmLabel="Save commission"
          busy={busy}
          onConfirm={saveSellerRate}
          onCancel={() => !busy && setRateFor(null)}
        >
          <fieldset className="commission-choice">
            <legend className="sr-only">Commission for this shop</legend>
            <label>
              <input type="radio" name="commission-kind" checked={!ownRate} onChange={() => setOwnRate(false)} />
              <span>
                Platform rate <small>{commission ? `${commission.platformRate}%, follows changes to the platform rate` : ''}</small>
              </span>
            </label>
            <label>
              <input type="radio" name="commission-kind" checked={ownRate} onChange={() => setOwnRate(true)} />
              <span>A rate agreed with this shop</span>
            </label>
            {ownRate && (
              <label className="pf-field">
                <span className="pf-field__label">Rate</span>
                <span className="commission-form__input">
                  <input
                    type="text"
                    inputMode="decimal"
                    value={rateText}
                    maxLength={5}
                    onChange={(e) => {
                      setRateText(e.target.value);
                      setRateError('');
                    }}
                    aria-invalid={!!rateError}
                  />
                  <span aria-hidden="true">%</span>
                </span>
                {rateError && <span className="field__error">{rateError}</span>}
              </label>
            )}
          </fieldset>
        </ConfirmDialog>
      </AccountPanel>
    </div>
  );
}
