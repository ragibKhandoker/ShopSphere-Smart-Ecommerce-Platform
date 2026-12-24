import { AlertCircle, ArrowLeft, Check, ImagePlus, Loader2, Plus, Search, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { adminCampaignApi } from '../../api/campaignApi.ts';
import AccountPanel from '../../components/account/AccountPanel.tsx';
import { TYPE_LABELS } from '../../components/campaigns/campaignLabels.ts';
import Field from '../../components/common/ProductField.tsx';
import ItemPhoto from '../../components/orders/ItemPhoto.tsx';
import { useShop } from '../../context/ShopContext.tsx';
import type { AdminCampaignDetails, CampaignDiscountType, CampaignProductOption, CampaignType, SaveCampaignRequest } from '../../types/campaign.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { formatPrice } from '../../utils/format.js';

const TYPES = Object.keys(TYPE_LABELS) as CampaignType[];
const DISCOUNTS: [CampaignDiscountType, string][] = [
  ['percentage', '% off'],
  ['fixed_amount', '৳ off'],
  ['fixed_price', 'Sale price'],
];
const MAX_PERCENT = 99;
const MAX_PER_CUSTOMER = 100;
const BANNER_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const BANNER_MAX = 5 * 1024 * 1024;

/** A product in the campaign, as the form edits it (numbers as typed). */
interface Row {
  productId: string;
  title: string;
  image: string;
  brand: string;
  category: string;
  sellingPrice: number;
  oldPrice: number | null;
  stock: number;
  sold: number;
  discountType: CampaignDiscountType;
  discountValue: string;
  allocatedStock: string;
  maxPerCustomer: string;
}

interface FormState {
  name: string;
  description: string;
  type: CampaignType;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  status: 'draft' | 'scheduled';
  bannerImage: string;
}

const pad = (n: number) => String(n).padStart(2, '0');
const localDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const localTime = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
/** The date and time boxes (this device's time zone) as one moment. */
const momentOf = (date: string, time: string) => (date && time ? new Date(`${date}T${time}`) : null);

const round2 = (n: number) => Math.round(n * 100) / 100;
/** The same sum the server does (services/campaignPricing.ts); the server's answer is what counts. */
export const salePrice = (selling: number, type: CampaignDiscountType, value: number) =>
  round2(Math.max(0, type === 'percentage' ? selling * (1 - value / 100) : type === 'fixed_amount' ? selling - value : value));

const rowIssue = (r: Row): string | null => {
  const v = Number(r.discountValue);
  if (r.discountValue.trim() === '' || !Number.isFinite(v) || v <= 0) return 'Enter a discount above 0';
  if (r.discountType === 'percentage' && v > MAX_PERCENT) return `At most ${MAX_PERCENT}% off`;
  if (r.discountType !== 'percentage' && v >= r.sellingPrice) return `Must be less than ${formatPrice(r.sellingPrice)}`;
  if (!(salePrice(r.sellingPrice, r.discountType, v) > 0)) return 'The sale price must be more than ৳0';
  if (r.allocatedStock.trim()) {
    const n = Number(r.allocatedStock);
    if (!Number.isInteger(n) || n < 1) return 'Campaign stock: a whole number, 1 or more';
    if (n < r.sold) return `${r.sold} already sold: stock can’t be lower`;
    if (n - r.sold > r.stock) return `Only ${r.stock} in stock`;
  }
  if (r.maxPerCustomer.trim()) {
    const n = Number(r.maxPerCustomer);
    if (!Number.isInteger(n) || n < 1 || n > MAX_PER_CUSTOMER) return `Limit per customer: 1 to ${MAX_PER_CUSTOMER}`;
  }
  return null;
};

const rowFromOption = (p: CampaignProductOption): Row => ({
  productId: p.id,
  title: p.title,
  image: p.image,
  brand: p.brand,
  category: p.category,
  sellingPrice: p.sellingPrice,
  oldPrice: p.oldPrice,
  stock: p.stock,
  sold: 0,
  discountType: 'percentage',
  discountValue: '10',
  allocatedStock: '',
  maxPerCustomer: '',
});

const rowsFrom = (c: AdminCampaignDetails): Row[] =>
  c.products
    .filter((p) => p.productId)
    .map((p) => ({
      productId: p.productId,
      title: p.title,
      image: p.image,
      brand: p.brand,
      category: p.category,
      sellingPrice: p.sellingPrice,
      oldPrice: p.oldPrice,
      stock: p.stock,
      sold: p.soldQuantity,
      discountType: p.discountType,
      discountValue: String(p.discountValue),
      allocatedStock: p.allocatedStock === null ? '' : String(p.allocatedStock),
      maxPerCustomer: p.maxPerCustomer === null ? '' : String(p.maxPerCustomer),
    }));

const initialForm = (): FormState => {
  // Tomorrow 10:00 to 22:00: a typical one-day flash sale.
  const start = new Date();
  start.setDate(start.getDate() + 1);
  start.setHours(10, 0, 0, 0);
  const end = new Date(start);
  end.setHours(22, 0, 0, 0);
  return { name: '', description: '', type: 'flash_sale', startDate: localDate(start), startTime: '10:00', endDate: localDate(end), endTime: '22:00', status: 'scheduled', bannerImage: '' };
};

// ---------- Product picker ----------

function ProductPicker({ chosen, onAdd, startAt, endAt, exclude }: { chosen: Set<string>; onAdd: (p: CampaignProductOption) => void; startAt: Date | null; endAt: Date | null; exclude?: string }) {
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Awaited<ReturnType<typeof adminCampaignApi.productOptions>> | null>(null);
  const [error, setError] = useState('');
  const call = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(text.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [text]);

  const range = startAt && endAt && endAt > startAt ? { startAt: startAt.toISOString(), endAt: endAt.toISOString() } : {};
  const windowKey = JSON.stringify(range);
  useEffect(() => {
    const mine = ++call.current;
    setError('');
    adminCampaignApi
      .productOptions({ search, category, page, limit: 8, ...JSON.parse(windowKey), ...(exclude && { exclude }) })
      .then((res) => mine === call.current && setData(res))
      .catch((err) => mine === call.current && setError(readApiError(err).message));
  }, [search, category, page, windowKey, exclude]);

  return (
    <div className="cpick">
      <div className="cpick__bar">
        <div className="seller-search">
          <Search size={16} aria-hidden="true" />
          <input type="search" placeholder="Search by name, brand or SKU" aria-label="Search products" value={text} onChange={(e) => setText(e.target.value)} maxLength={80} />
        </div>
        <select
          value={category}
          onChange={(e) => {
            setCategory(e.target.value);
            setPage(1);
          }}
          aria-label="Category"
          className="camp-select"
        >
          <option value="">All categories</option>
          {(data?.categories ?? []).map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>
      {error ? (
        <p className="field__error">{error}</p>
      ) : !data ? (
        <div className="so-skeleton" aria-busy="true">
          <span className="skeleton" />
          <span className="skeleton" />
        </div>
      ) : data.products.length === 0 ? (
        <p className="cpick__empty">No products match.</p>
      ) : (
        <ul className="cpick__list">
          {data.products.map((p) => {
            const added = chosen.has(p.id);
            return (
              <li key={p.id} className={added ? 'is-added' : ''}>
                <ItemPhoto image={p.image} size={44} />
                <span className="cpick__info">
                  <strong title={p.title}>{p.title}</strong>
                  <small>
                    {p.brand && `${p.brand} · `}
                    {p.category} · {p.stock > 0 ? `${p.stock} in stock` : 'Out of stock'}
                  </small>
                  {p.busyIn && <small className="cpick__busy">Already in “{p.busyIn}” at this time</small>}
                </span>
                <span className="cpick__price">
                  <strong>{formatPrice(p.sellingPrice)}</strong>
                  {p.oldPrice && <del>{formatPrice(p.oldPrice)}</del>}
                </span>
                <button type="button" className={`btn btn--sm ${added ? 'btn--ghost' : 'btn--primary'}`} onClick={() => onAdd(p)} disabled={added || Boolean(p.busyIn)}>
                  {added ? <Check size={14} /> : <Plus size={14} />} {added ? 'Added' : 'Add'}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {data && data.pages > 1 && (
        <div className="cpick__pages">
          <button type="button" className="btn btn--ghost btn--sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            Previous
          </button>
          <span>
            Page {data.page} of {data.pages}
          </span>
          <button type="button" className="btn btn--ghost btn--sm" disabled={page >= data.pages} onClick={() => setPage((p) => p + 1)}>
            Next
          </button>
        </div>
      )}
    </div>
  );
}

// ---------- The form ----------

// /admin/campaigns/new and /admin/campaigns/:id/edit. Only the kind of discount and its value are sent: the
// server works out every price, and checks dates, stock and overlaps with other campaigns.
export default function AdminCampaignFormPage() {
  const { id } = useParams();
  const editing = Boolean(id);
  const navigate = useNavigate();
  const { notify } = useShop();

  const [form, setForm] = useState<FormState>(initialForm);
  const [rows, setRows] = useState<Row[]>([]);
  const [existing, setExisting] = useState<AdminCampaignDetails | null>(null);
  const [loading, setLoading] = useState(editing);
  const [loadError, setLoadError] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<File | null>(null);
  const [bannerPreview, setBannerPreview] = useState('');
  const formRef = useRef<HTMLFormElement>(null);

  const started = existing ? existing.status === 'active' || existing.status === 'paused' : false;

  useEffect(() => {
    document.title = `${editing ? 'Edit campaign' : 'New campaign'} | Admin`;
  }, [editing]);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setLoadError('');
    try {
      const { campaign } = await adminCampaignApi.get(id);
      setExisting(campaign);
      const s = new Date(campaign.startAt);
      const e = new Date(campaign.endAt);
      setForm({
        name: campaign.name,
        description: campaign.description,
        type: campaign.type,
        startDate: localDate(s),
        startTime: localTime(s),
        endDate: localDate(e),
        endTime: localTime(e),
        status: campaign.status === 'draft' ? 'draft' : 'scheduled',
        bannerImage: campaign.bannerImage,
      });
      setRows(rowsFrom(campaign));
    } catch (err) {
      setLoadError(readApiError(err).message);
    } finally {
      setLoading(false);
    }
  }, [id]);
  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!banner) return setBannerPreview('');
    const url = URL.createObjectURL(banner);
    setBannerPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [banner]);

  const set = (changes: Partial<FormState>) => {
    setForm((f) => ({ ...f, ...changes }));
    setErrors((e) => {
      const next = { ...e };
      for (const k of Object.keys(changes)) delete next[k.replace(/Date$|Time$/, 'At')];
      return next;
    });
  };
  const setRow = (i: number, changes: Partial<Row>) => {
    setRows((list) => list.map((r, j) => (j === i ? { ...r, ...changes } : r)));
    setErrors((e) => {
      const next = { ...e };
      for (const k of Object.keys(next)) if (k.startsWith(`products.${i}`)) delete next[k];
      return next;
    });
  };

  const startAt = momentOf(form.startDate, form.startTime);
  const endAt = momentOf(form.endDate, form.endTime);
  const chosen = useMemo(() => new Set(rows.map((r) => r.productId)), [rows]);

  const check = (): Record<string, string> => {
    const e: Record<string, string> = {};
    if (form.name.trim().length < 3) e.name = 'Campaign name must be 3–120 characters';
    if (!startAt) e.startAt = 'Choose the start date and time';
    if (!endAt) e.endAt = 'Choose the end date and time';
    if (startAt && endAt && endAt <= startAt) e.endAt = 'The end must be after the start';
    if (endAt && form.status === 'scheduled' && endAt <= new Date()) e.endAt = 'The end has already passed';
    if (form.status === 'scheduled' && rows.length === 0) e.products = 'Add at least one product before scheduling';
    rows.forEach((r, i) => {
      const issue = rowIssue(r);
      if (issue) e[`products.${i}`] = `${r.title}: ${issue}`;
    });
    return e;
  };

  const onBanner = (file: File | undefined) => {
    if (!file) return;
    if (!BANNER_TYPES.includes(file.type)) return setErrors((e) => ({ ...e, image: 'Choose a JPG, PNG or WEBP picture' }));
    if (file.size > BANNER_MAX) return setErrors((e) => ({ ...e, image: 'The picture must be 5 MB or smaller' }));
    setErrors(({ image: _, ...e }) => e);
    setBanner(file);
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const found = check();
    setErrors(found);
    setFormError('');
    if (Object.keys(found).length) {
      setFormError(Object.values(found)[0]);
      formRef.current?.querySelector('[aria-invalid="true"], .field__error')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    const body: SaveCampaignRequest = {
      name: form.name.trim(),
      description: form.description.trim(),
      type: form.type,
      startAt: (started && existing ? new Date(existing.startAt) : startAt!).toISOString(),
      endAt: endAt!.toISOString(),
      status: form.status,
      ...(!banner && { bannerImage: form.bannerImage.trim() }),
      products: rows.map((r) => ({
        productId: r.productId,
        discountType: r.discountType,
        discountValue: Number(r.discountValue),
        allocatedStock: r.allocatedStock.trim() ? Number(r.allocatedStock) : null,
        maxPerCustomer: r.maxPerCustomer.trim() ? Number(r.maxPerCustomer) : null,
      })),
    };
    setSaving(true);
    try {
      const res = id ? await adminCampaignApi.update(id, body) : await adminCampaignApi.create(body);
      let warning = res.warning;
      if (banner) {
        try {
          warning = (await adminCampaignApi.uploadBanner(res.campaign.id, banner)).warning ?? warning;
        } catch (err) {
          notify(`Campaign saved, but the banner wasn’t: ${readApiError(err).message}`, { variant: 'error' });
        }
      }
      notify(warning ?? res.message, { variant: warning ? 'warning' : 'success', title: res.message });
      navigate(`/admin/campaigns/${res.campaign.id}`);
    } catch (err) {
      const { message, fields } = readApiError(err);
      setErrors(fields as Record<string, string>);
      setFormError(message);
      setSaving(false);
    }
  };

  const title = editing ? 'Edit campaign' : 'Create new campaign';
  const backTo = id ? `/admin/campaigns/${id}` : '/admin/campaigns';
  const bannerShown = bannerPreview || form.bannerImage;

  return (
    <AccountPanel
      title={title}
      description="It starts and ends by itself at the times below (your device’s time zone). Customers see upcoming campaigns with a countdown."
      action={
        <Link to={backTo} className="btn btn--ghost btn--sm">
          <ArrowLeft size={15} aria-hidden="true" /> Back
        </Link>
      }
    >
      {loading ? (
        <div className="acc-skeleton-lines" aria-busy="true" aria-label="Loading">
          <span className="skeleton" />
          <span className="skeleton" />
          <span className="skeleton" />
        </div>
      ) : loadError ? (
        <div className="form-alert" role="alert">
          <AlertCircle size={16} aria-hidden="true" /> <span>{loadError}</span>
        </div>
      ) : (
        <form ref={formRef} className="product-form camp-form" onSubmit={onSubmit} noValidate aria-busy={saving}>
          {formError && (
            <div className="form-alert form-alert--tight" role="alert">
              <AlertCircle size={16} aria-hidden="true" /> <span>{formError}</span>
            </div>
          )}

          <section className="product-form__section">
            <h3>Campaign</h3>
            <div className="account-form__grid">
              <Field label="Campaign name" error={errors.name}>
                <input value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Winter Mega Flash Sale" maxLength={120} aria-invalid={Boolean(errors.name)} disabled={saving} />
              </Field>
              <Field label="Campaign type" error={errors.type}>
                <select value={form.type} onChange={(e) => set({ type: e.target.value as CampaignType })} disabled={saving}>
                  {TYPES.map((t) => (
                    <option key={t} value={t}>
                      {TYPE_LABELS[t]}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <Field label="Description" optional error={errors.description} hint="Shown on the campaign page.">
              <textarea rows={3} value={form.description} onChange={(e) => set({ description: e.target.value })} placeholder="Enjoy exclusive discounts on selected products." maxLength={2000} disabled={saving} />
            </Field>

            <div className="camp-banner">
              <div className={`camp-banner__preview ${bannerShown ? '' : 'is-empty'}`} style={bannerShown ? { backgroundImage: `url("${bannerShown}")` } : undefined} aria-hidden="true">
                {!bannerShown && <ImagePlus size={26} />}
              </div>
              <div className="camp-banner__fields">
                <span className="pf-field__label">
                  Banner image <span className="field__optional">(optional)</span>
                </span>
                <div className="camp-banner__buttons">
                  <label className="btn btn--ghost btn--sm camp-banner__upload">
                    <ImagePlus size={15} aria-hidden="true" /> {banner ? 'Change picture' : 'Upload picture'}
                    <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => onBanner(e.target.files?.[0])} disabled={saving} className="sr-only" />
                  </label>
                  {(banner || form.bannerImage) && (
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      onClick={() => {
                        setBanner(null);
                        set({ bannerImage: '' });
                      }}
                      disabled={saving}
                    >
                      <X size={15} aria-hidden="true" /> Remove
                    </button>
                  )}
                </div>
                {!banner && (
                  <input
                    className="camp-banner__link"
                    value={form.bannerImage}
                    onChange={(e) => set({ bannerImage: e.target.value })}
                    placeholder="…or paste an image link (https://)"
                    aria-label="Banner image link"
                    aria-invalid={Boolean(errors.bannerImage)}
                    disabled={saving}
                  />
                )}
                {errors.image || errors.bannerImage ? (
                  <span className="field__error" role="alert">
                    {errors.image || errors.bannerImage}
                  </span>
                ) : (
                  <span className="pf-field__hint">JPG, PNG or WEBP up to 5 MB. Wide pictures (about 3:1) look best.</span>
                )}
              </div>
            </div>
          </section>

          <section className="product-form__section">
            <h3>Schedule</h3>
            {started && <p className="camp-form__note">This campaign has started, so its start can’t change. You can still move its end.</p>}
            <div className="camp-dates">
              <Field label="Start date" error={errors.startAt}>
                <input type="date" value={form.startDate} onChange={(e) => set({ startDate: e.target.value })} aria-invalid={Boolean(errors.startAt)} disabled={saving || started} />
              </Field>
              <Field label="Start time">
                <input type="time" value={form.startTime} onChange={(e) => set({ startTime: e.target.value })} disabled={saving || started} />
              </Field>
              <Field label="End date" error={errors.endAt}>
                <input type="date" value={form.endDate} min={form.startDate || undefined} onChange={(e) => set({ endDate: e.target.value })} aria-invalid={Boolean(errors.endAt)} disabled={saving} />
              </Field>
              <Field label="End time">
                <input type="time" value={form.endTime} onChange={(e) => set({ endTime: e.target.value })} disabled={saving} />
              </Field>
            </div>
            {startAt && endAt && endAt > startAt && (
              <p className="pf-field__hint">
                Runs for {Math.round(((endAt.getTime() - startAt.getTime()) / 3_600_000) * 10) / 10} hours, from{' '}
                {startAt.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })} to {endAt.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}.
              </p>
            )}

            {!started && (
              <fieldset className="camp-status">
                <legend className="pf-field__label">Campaign status</legend>
                <label className={form.status === 'draft' ? 'is-active' : ''}>
                  <input type="radio" name="status" checked={form.status === 'draft'} onChange={() => set({ status: 'draft' })} disabled={saving} />
                  <span>
                    <strong>Draft</strong>
                    <small>Keep preparing it. Customers don’t see it.</small>
                  </span>
                </label>
                <label className={form.status === 'scheduled' ? 'is-active' : ''}>
                  <input type="radio" name="status" checked={form.status === 'scheduled'} onChange={() => set({ status: 'scheduled' })} disabled={saving} />
                  <span>
                    <strong>Scheduled</strong>
                    <small>Shown as upcoming now; starts by itself at the start time.</small>
                  </span>
                </label>
              </fieldset>
            )}
          </section>

          <section className="product-form__section">
            <h3>
              Products <span className="camp-form__count">{rows.length}</span>
            </h3>
            {errors.products && (
              <p className="field__error" role="alert">
                {errors.products}
              </p>
            )}
            {rows.length > 0 && (
              <div className="camp-rows">
                {rows.map((r, i) => {
                  const value = Number(r.discountValue);
                  const price = Number.isFinite(value) && value > 0 ? salePrice(r.sellingPrice, r.discountType, value) : null;
                  const off = price !== null && price < r.sellingPrice ? Math.round(((r.sellingPrice - price) / r.sellingPrice) * 100) : 0;
                  const error = errors[`products.${i}`] ?? errors[`products.${i}.discountValue`] ?? errors[`products.${i}.allocatedStock`] ?? errors[`products.${i}.maxPerCustomer`];
                  return (
                    <div key={r.productId} className={`camp-row ${error ? 'has-error' : ''}`}>
                      <div className="camp-row__product">
                        <ItemPhoto image={r.image} size={48} />
                        <span>
                          <strong title={r.title}>{r.title}</strong>
                          <small>
                            {r.brand && `${r.brand} · `}
                            {r.category} · {r.stock} in stock{r.sold > 0 && ` · ${r.sold} sold in this campaign`}
                          </small>
                          <small>
                            Selling at {formatPrice(r.sellingPrice)}
                            {r.oldPrice && (
                              <>
                                {' '}
                                (regular <del>{formatPrice(r.oldPrice)}</del>)
                              </>
                            )}
                          </small>
                        </span>
                        <button
                          type="button"
                          className="icon-btn is-danger"
                          onClick={() => setRows((list) => list.filter((_, j) => j !== i))}
                          disabled={saving || r.sold > 0}
                          title={r.sold > 0 ? 'Already sold in this campaign: it stays' : 'Remove'}
                          aria-label={`Remove ${r.title}`}
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                      <div className="camp-row__fields">
                        <label>
                          <span>Discount</span>
                          <span className="camp-row__discount">
                            <select value={r.discountType} onChange={(e) => setRow(i, { discountType: e.target.value as CampaignDiscountType })} disabled={saving} aria-label="Discount type">
                              {DISCOUNTS.map(([v, l]) => (
                                <option key={v} value={v}>
                                  {l}
                                </option>
                              ))}
                            </select>
                            <input
                              type="number"
                              inputMode="decimal"
                              min={0}
                              step={r.discountType === 'percentage' ? 1 : 'any'}
                              value={r.discountValue}
                              onChange={(e) => setRow(i, { discountValue: e.target.value })}
                              aria-label={r.discountType === 'percentage' ? 'Percent off' : r.discountType === 'fixed_amount' ? 'Taka off' : 'Sale price in taka'}
                              aria-invalid={Boolean(error)}
                              disabled={saving}
                            />
                          </span>
                        </label>
                        <div className="camp-row__price" aria-live="polite">
                          <span>Campaign price</span>
                          {price !== null && price > 0 && price < r.sellingPrice ? (
                            <strong>
                              {formatPrice(price)} <em>-{off}%</em>
                            </strong>
                          ) : (
                            <strong className="is-bad">—</strong>
                          )}
                        </div>
                        <label>
                          <span>Campaign stock</span>
                          <input type="number" inputMode="numeric" min={1} step={1} value={r.allocatedStock} onChange={(e) => setRow(i, { allocatedStock: e.target.value })} placeholder="No limit" disabled={saving} />
                        </label>
                        <label>
                          <span>Max per customer</span>
                          <input type="number" inputMode="numeric" min={1} max={MAX_PER_CUSTOMER} step={1} value={r.maxPerCustomer} onChange={(e) => setRow(i, { maxPerCustomer: e.target.value })} placeholder="No limit" disabled={saving} />
                        </label>
                      </div>
                      {error && (
                        <span className="field__error" role="alert">
                          {error}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            <h4 className="camp-form__sub">Add products</h4>
            <ProductPicker chosen={chosen} onAdd={(p) => setRows((list) => [...list, rowFromOption(p)])} startAt={started && existing ? new Date(existing.startAt) : startAt} endAt={endAt} exclude={id} />
          </section>

          <div className="account-form__actions">
            <Link to={backTo} className="btn btn--ghost">
              Cancel
            </Link>
            <button type="submit" className="btn btn--primary" disabled={saving}>
              {saving && <Loader2 size={16} className="spin" aria-hidden="true" />}
              {editing ? 'Save changes' : form.status === 'draft' ? 'Save draft' : 'Schedule campaign'}
            </button>
          </div>
        </form>
      )}
    </AccountPanel>
  );
}
