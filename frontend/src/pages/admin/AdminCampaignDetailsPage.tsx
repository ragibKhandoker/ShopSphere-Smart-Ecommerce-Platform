import { AlertCircle, ArrowLeft, BadgeDollarSign, Boxes, ExternalLink, Eye, Package, Pause, Pencil, Percent, Play, ShoppingCart, Trash2, XCircle, Zap } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { adminCampaignApi } from '../../api/campaignApi.ts';
import AccountPanel from '../../components/account/AccountPanel.tsx';
import CampaignCountdown from '../../components/campaigns/CampaignCountdown.tsx';
import CampaignStatusBadge from '../../components/campaigns/CampaignStatusBadge.tsx';
import { STATUS_LABELS, TYPE_LABELS } from '../../components/campaigns/campaignLabels.ts';
import useCampaignActions, { actionsFor, type CampaignAction } from '../../components/campaigns/useCampaignActions.tsx';
import ItemPhoto from '../../components/orders/ItemPhoto.tsx';
import type { AdminCampaignDetails, CampaignDiscountType } from '../../types/campaign.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { formatPrice } from '../../utils/format.js';
import { formatDateTime } from '../../utils/orderStatus.ts';
import { syncServerClock } from '../../utils/serverClock.ts';

const DISCOUNT_LABEL = (type: CampaignDiscountType, value: number) =>
  type === 'percentage' ? `${value}% off` : type === 'fixed_amount' ? `${formatPrice(value)} off` : `Fixed ${formatPrice(value)}`;

const ACTION_BUTTON: Record<CampaignAction, { label: string; icon: typeof Pause; className: string }> = {
  pause: { label: 'Pause', icon: Pause, className: 'btn--ghost' },
  resume: { label: 'Resume', icon: Play, className: 'btn--primary' },
  cancel: { label: 'Cancel campaign', icon: XCircle, className: 'btn--ghost camp-danger' },
  delete: { label: 'Delete', icon: Trash2, className: 'btn--ghost camp-danger' },
};

// /admin/campaigns/:id: a campaign's settings, products with their sale prices and stock, performance from real
// orders, and its history.
export default function AdminCampaignDetailsPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [campaign, setCampaign] = useState<AdminCampaignDetails | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const res = await adminCampaignApi.get(id);
      syncServerClock(res.serverTime);
      setCampaign(res.campaign);
    } catch (err) {
      setError(readApiError(err).message);
    }
  }, [id]);
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    document.title = `${campaign?.name ?? 'Campaign'} | Admin`;
  }, [campaign]);

  const { ask, dialog } = useCampaignActions((action) => (action === 'delete' ? navigate('/admin/campaigns') : load()));

  const back = (
    <Link to="/admin/campaigns" className="btn btn--ghost btn--sm">
      <ArrowLeft size={15} aria-hidden="true" /> All campaigns
    </Link>
  );

  if (error && !campaign) {
    return (
      <AccountPanel title="Campaign" action={back}>
        <div className="form-alert" role="alert">
          <AlertCircle size={16} aria-hidden="true" /> <span>{error}</span>
        </div>
      </AccountPanel>
    );
  }
  if (!campaign) {
    return (
      <AccountPanel title="Campaign" action={back}>
        <div className="acc-skeleton-lines" aria-busy="true" aria-label="Loading">
          <span className="skeleton" />
          <span className="skeleton" />
          <span className="skeleton" />
        </div>
      </AccountPanel>
    );
  }

  const c = campaign;
  const p = c.performance;
  const editable = !['completed', 'cancelled'].includes(c.status);
  const publicLink = c.status === 'active' || c.status === 'scheduled';

  return (
    <>
      <AccountPanel title={c.name} description={`${TYPE_LABELS[c.type]} · created by ${c.createdBy} on ${formatDateTime(c.createdAt)}`} action={back}>
        <div className={`camp-hero ${c.bannerImage ? 'has-banner' : ''}`} style={c.bannerImage ? { backgroundImage: `url("${c.bannerImage}")` } : undefined}>
          <div className="camp-hero__info">
            <CampaignStatusBadge status={c.status} />
            <dl>
              <div>
                <dt>Starts</dt>
                <dd>{formatDateTime(c.startAt)}</dd>
              </div>
              <div>
                <dt>Ends</dt>
                <dd>{formatDateTime(c.endAt)}</dd>
              </div>
            </dl>
          </div>
          {c.status === 'scheduled' && <CampaignCountdown target={c.startAt} label="Starts in" onEnd={load} className="cd--compact" />}
          {c.status === 'active' && <CampaignCountdown target={c.endAt} label="Ends in" onEnd={load} className="cd--compact" />}
        </div>

        {c.description && <p className="camp-desc">{c.description}</p>}

        <div className="camp-bar">
          {editable && (
            <Link to={`/admin/campaigns/${c.id}/edit`} className="btn btn--primary btn--sm">
              <Pencil size={15} aria-hidden="true" /> Edit campaign
            </Link>
          )}
          {actionsFor(c).map((a) => {
            const { label, icon: Icon, className } = ACTION_BUTTON[a];
            return (
              <button key={a} type="button" className={`btn btn--sm ${className}`} onClick={() => ask(c, a)}>
                <Icon size={15} aria-hidden="true" /> {label}
              </button>
            );
          })}
          {publicLink && (
            <Link to={`/campaigns/${c.slug}`} className="btn btn--ghost btn--sm" target="_blank" rel="noopener">
              <ExternalLink size={15} aria-hidden="true" /> Customer page
            </Link>
          )}
        </div>

        <h3 className="camp-h">Performance</h3>
        <div className="acc-stats camp-stats">
          {[
            { label: 'Orders', value: p.orders.toLocaleString('en-IN'), note: 'With a sale-price line', icon: ShoppingCart, tone: 'primary' },
            { label: 'Units sold', value: p.units.toLocaleString('en-IN'), note: 'Not cancelled', icon: Package, tone: 'accent' },
            { label: 'Revenue', value: formatPrice(p.revenue), note: 'At sale prices', icon: BadgeDollarSign, tone: 'success' },
            { label: 'Sell-through', value: p.sellThrough === null ? '–' : `${p.sellThrough}%`, note: p.sellThrough === null ? 'No campaign stock limits' : 'Of the campaign stock', icon: Boxes, tone: 'primary' },
            { label: 'Conversion', value: p.conversionRate === null ? '–' : `${p.conversionRate}%`, note: p.conversionRate === null ? 'No page views counted yet' : `Orders per ${p.views.toLocaleString('en-IN')} product views`, icon: Percent, tone: 'accent' },
          ].map(({ label, value, note, icon: Icon, tone }) => (
            <div key={label} className="acc-stat">
              <span className={`acc-stat__icon acc-stat__icon--${tone}`} aria-hidden="true">
                <Icon size={20} />
              </span>
              <span className="acc-stat__text">
                <span className="acc-stat__label">{label}</span>
                <strong>{value}</strong>
                <small>{note}</small>
              </span>
            </div>
          ))}
        </div>

        <h3 className="camp-h">
          Products <span className="camp-form__count">{c.products.length}</span>
        </h3>
        {c.products.length === 0 ? (
          <p className="camp-desc">No products yet. {editable && <Link to={`/admin/campaigns/${c.id}/edit`}>Add products</Link>}</p>
        ) : (
          <div className="camp-table-wrap">
            <table className="camp-table camp-table--products">
              <thead>
                <tr>
                  <th scope="col">Product</th>
                  <th scope="col">Discount</th>
                  <th scope="col" className="num">
                    Selling price
                  </th>
                  <th scope="col" className="num">
                    Campaign price
                  </th>
                  <th scope="col" className="num">
                    Campaign stock
                  </th>
                  <th scope="col" className="num">
                    Sold
                  </th>
                  <th scope="col" className="num">
                    Per customer
                  </th>
                </tr>
              </thead>
              <tbody>
                {c.products.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <span className="camp-cell">
                        <ItemPhoto image={row.image} size={40} />
                        <span>
                          {row.productId ? (
                            <Link to={`/product/${row.productId}`} target="_blank" rel="noopener">
                              <strong>{row.title}</strong>
                            </Link>
                          ) : (
                            <strong>{row.title}</strong>
                          )}
                          <small>
                            {row.brand && `${row.brand} · `}
                            {row.stock} in stock
                            {row.unavailable && <span className="camp-warn"> · Can’t be ordered now</span>}
                          </small>
                        </span>
                      </span>
                    </td>
                    <td data-label="Discount">{DISCOUNT_LABEL(row.discountType, row.discountValue)}</td>
                    <td data-label="Selling price" className="num">
                      {formatPrice(row.sellingPrice)}
                    </td>
                    <td data-label="Campaign price" className="num">
                      <strong>{formatPrice(row.campaignPrice)}</strong> <span className="camp-off">-{row.discount}%</span>
                    </td>
                    <td data-label="Campaign stock" className="num">
                      {row.allocatedStock === null ? 'No limit' : `${row.remaining} of ${row.allocatedStock} left`}
                    </td>
                    <td data-label="Sold" className="num">
                      {row.soldQuantity}
                    </td>
                    <td data-label="Per customer" className="num">
                      {row.maxPerCustomer ?? 'No limit'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <h3 className="camp-h">History</h3>
        <ol className="camp-history">
          {c.history.map((h, i) => (
            <li key={i}>
              <span className={`camp-history__dot cbadge--${h.status}`} aria-hidden="true">
                {h.status === 'active' ? <Zap size={12} /> : <Eye size={12} />}
              </span>
              <span>
                <strong>{STATUS_LABELS[h.status]}</strong>
                {h.note && ` · ${h.note}`}
                <small>
                  {formatDateTime(h.at)} · {h.by}
                </small>
              </span>
            </li>
          ))}
        </ol>
      </AccountPanel>
      {dialog}
    </>
  );
}
