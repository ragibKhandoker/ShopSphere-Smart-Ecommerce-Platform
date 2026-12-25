import { AlertCircle, ArrowLeft, CalendarClock, ExternalLink, FileEdit, ImageOff, Loader2, Plus, Save, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent, type KeyboardEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { productDescription, productTitle } from '../../../seo/pages.mjs';
import { searchAllBrands } from '../../api/brandApi.ts';
import { categoryApi } from '../../api/categoryApi.ts';
import { productAdminApi } from '../../api/productAdminApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import ImageManager from '../../components/admin/products/ImageManager.tsx';
import { AVAILABILITY_LABELS, StatusBadges, StockBadge, stockStatusOf } from '../../components/admin/products/ProductChips.tsx';
import BrandSelect, { NO_BRAND, type ChosenBrand } from '../../components/brand/BrandSelect.tsx';
import CategorySelect from '../../components/category/CategorySelect.tsx';
import Field from '../../components/common/ProductField.tsx';
import { site } from '../../config/seo.ts';
import { useShop } from '../../context/ShopContext.tsx';
import type { FieldErrors } from '../../types/account.ts';
import type {
  AdminProduct,
  AdminProductPayload,
  ProductAvailability,
  ProductStatus,
  ProductVisibility,
} from '../../types/adminProduct.ts';
import type { AdminCategory } from '../../types/category.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { brandChange } from '../../utils/brands.ts';
import { formatPrice } from '../../utils/format.js';
import { sized } from '../../utils/image.js';
import { productPath } from '../../utils/productShare.ts';
import { formatDateTime } from '../../utils/orderStatus.ts';
import {
  DEFAULT_LIMITS,
  existingItems,
  itemSrc,
  toLayout,
  type GalleryItem,
  type UploadLimits,
} from '../../utils/productImages.ts';

const MAX_HIGHLIGHTS = 8;
const MAX_TAGS = 20;
const MAX_PRICE = 10_000_000;
const MAX_KEYWORDS = 10;
const CANONICAL_RE = /^\/(?:product\/[a-z\d]+(?:-[a-z\d]+)*|category(?:\/[a-z\d]+(?:-[a-z\d]+)*)+)$/i;
const SKU_RE = /^[A-Z0-9][A-Z0-9._-]{1,39}$/i;

interface FormState {
  title: string;
  shortDescription: string;
  description: string;
  sku: string;
  brand: ChosenBrand;
  /** Slug of the main or sub-category it goes into. */
  category: string;
  regularPrice: string;
  discountPrice: string;
  costPrice: string;
  stock: string;
  lowStockThreshold: string;
  availability: ProductAvailability;
  tags: string[];
  highlights: string[];
  isFeatured: boolean;
  isFlashSale: boolean;
  /** datetime-local value in this device's time zone; '' = no end. */
  flashSaleEndsAt: string;
  isBestSeller: boolean;
  isNewArrival: boolean;
  status: ProductStatus;
  visibility: ProductVisibility;
  seoTitle: string;
  seoDescription: string;
  seoImage: string;
  canonicalPath: string;
  /** With commas. */
  seoKeywords: string;
}

const EMPTY: FormState = {
  title: '',
  shortDescription: '',
  description: '',
  sku: '',
  brand: NO_BRAND,
  category: '',
  regularPrice: '',
  discountPrice: '',
  costPrice: '',
  stock: '',
  lowStockThreshold: '5',
  availability: 'available',
  tags: [],
  highlights: [''],
  isFeatured: false,
  isFlashSale: false,
  flashSaleEndsAt: '',
  isBestSeller: false,
  isNewArrival: false,
  status: 'active',
  visibility: 'public',
  seoTitle: '',
  seoDescription: '',
  seoImage: '',
  canonicalPath: '',
  seoKeywords: '',
};

/** An ISO time as a datetime-local value ("2026-12-20T18:30") in this device's time zone. */
const toLocalInput = (iso?: string | null) => {
  const time = iso ? Date.parse(iso) : NaN;
  if (Number.isNaN(time)) return '';
  const local = new Date(time - new Date(time).getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
};

/** A datetime-local value as an ISO time, or null for none. */
const fromLocalInput = (value: string) => {
  const time = value ? new Date(value).getTime() : NaN;
  return Number.isNaN(time) ? null : new Date(time).toISOString();
};

const fromProduct = (p: AdminProduct): FormState => ({
  title: p.title,
  shortDescription: p.shortDescription ?? '',
  description: p.description ?? '',
  sku: p.sku ?? '',
  brand: { id: p.brandId ?? null, name: p.brand },
  category: p.category,
  regularPrice: String(p.regularPrice ?? p.price),
  discountPrice: p.discountPrice ? String(p.discountPrice) : '',
  costPrice: p.costPrice !== undefined && p.costPrice !== null ? String(p.costPrice) : '',
  stock: String(p.stock),
  lowStockThreshold: String(p.lowStockThreshold ?? 5),
  availability: p.availability ?? 'available',
  tags: p.tags ?? [],
  highlights: p.highlights?.length ? p.highlights : [''],
  isFeatured: Boolean(p.isFeatured),
  isFlashSale: Boolean(p.isFlashSale),
  flashSaleEndsAt: toLocalInput(p.flashSaleEndsAt),
  isBestSeller: Boolean(p.isBestSeller),
  isNewArrival: Boolean(p.isNewArrival),
  status: p.status ?? 'active',
  visibility: p.visibility ?? 'public',
  seoTitle: p.seoTitle ?? '',
  seoDescription: p.seoDescription ?? '',
  seoImage: p.seoImage ?? '',
  canonicalPath: p.canonicalPath ?? '',
  seoKeywords: (p.seoKeywords ?? []).join(', '),
});

const num = (v: string) => (v.trim() === '' ? NaN : Number(v));
const keywordsOf = (text: string) => [...new Set(text.split(',').map((k) => k.trim().replace(/\s+/g, ' ').toLowerCase()).filter(Boolean))];
/** The address box also takes a full link to this shop: only its path is kept. */
const pathOf = (text: string) => {
  const value = text.trim();
  const own = [site.url, window.location.origin].find((origin) => value.startsWith(`${origin}/`));
  return own ? value.slice(own.length).split(/[?#]/)[0] : value;
};
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Discount % from the two prices (0 when there is no real discount). */
const discountPercent = (regular: number, discount: number) =>
  regular > 0 && discount > 0 && discount < regular ? Math.min(99, Math.round(((regular - discount) / regular) * 100)) : 0;

// The same rules as the server (validators/productValidator.ts), for instant feedback.
// The server checks everything again.
const validate = (f: FormState, photos: number, limits: UploadLimits, status: ProductStatus) => {
  const e: FieldErrors = {};
  const title = f.title.trim();
  if (title.length < 3 || title.length > 120) e.title = 'Product name must be 3–120 characters';
  const description = f.description.trim();
  if (description.length < 10) e.description = 'Describe the product in at least 10 characters';
  else if (description.length > 3000) e.description = 'Description must be at most 3000 characters';
  if (f.shortDescription.trim().length > 300) e.shortDescription = 'Short description must be at most 300 characters';
  if (f.sku.trim() && !SKU_RE.test(f.sku.trim())) e.sku = 'SKU must be 2–40 letters, numbers, dots, dashes or underscores';
  if (!f.category) e.category = 'Choose a category';

  const regular = num(f.regularPrice);
  if (!Number.isFinite(regular) || regular <= 0 || regular > MAX_PRICE) e.regularPrice = 'Enter a price greater than ৳0';
  if (f.discountPrice.trim()) {
    const discount = num(f.discountPrice);
    if (!Number.isFinite(discount) || discount <= 0) e.discountPrice = 'Enter a valid discount price, or leave it empty';
    else if (!e.regularPrice && discount >= regular) e.discountPrice = 'Discount price must be lower than the regular price';
  }
  if (f.costPrice.trim()) {
    const cost = num(f.costPrice);
    if (!Number.isFinite(cost) || cost < 0 || cost > MAX_PRICE) e.costPrice = 'Enter a valid cost price';
  }

  const stock = num(f.stock);
  if (!Number.isInteger(stock) || stock < 0 || stock > 100_000) e.stock = 'Stock must be a whole number from 0 to 100000';
  const threshold = num(f.lowStockThreshold);
  if (!Number.isInteger(threshold) || threshold < 0 || threshold > 10_000) e.lowStockThreshold = 'Enter a whole number from 0 to 10000';

  if (f.highlights.some((h) => h.trim().length > 120)) e.highlights = 'Each highlight must be at most 120 characters';
  if (f.tags.length > MAX_TAGS) e.tags = `Add at most ${MAX_TAGS} tags`;

  if (f.seoImage.trim() && !/^https:\/\/\S+$/i.test(f.seoImage.trim())) e.seoImage = 'Enter an image link starting with https://';
  if (f.canonicalPath.trim() && !CANONICAL_RE.test(pathOf(f.canonicalPath))) e.canonicalPath = 'Enter the address of a page of this shop, like /product/name or /category/name';
  const keywords = keywordsOf(f.seoKeywords);
  if (keywords.length > MAX_KEYWORDS) e.seoKeywords = `Add at most ${MAX_KEYWORDS} keywords`;
  else if (keywords.some((k) => k.length > 40)) e.seoKeywords = 'Keywords must be 1–40 characters each';

  if (photos > limits.maxImages) e.images = `A product can have at most ${limits.maxImages} photos`;
  else if (photos === 0 && status === 'active') e.images = 'Add at least one photo, or save the product as a draft';
  return e;
};

const toPayload = (f: FormState, status: ProductStatus, layout: AdminProductPayload['imageLayout'], before: AdminProduct | null): AdminProductPayload => ({
  title: f.title.trim(),
  shortDescription: f.shortDescription.trim(),
  description: f.description.trim(),
  sku: f.sku.trim().toUpperCase(),
  ...brandChange(f.brand, before),
  category: f.category,
  regularPrice: Number(f.regularPrice),
  discountPrice: f.discountPrice.trim() ? Number(f.discountPrice) : null,
  costPrice: f.costPrice.trim() ? Number(f.costPrice) : null,
  stock: Number(f.stock),
  lowStockThreshold: Number(f.lowStockThreshold),
  availability: f.availability,
  tags: f.tags,
  highlights: f.highlights.map((h) => h.trim()).filter(Boolean),
  isFeatured: f.isFeatured,
  isFlashSale: f.isFlashSale,
  // Only means something for a flash deal.
  flashSaleEndsAt: f.isFlashSale ? fromLocalInput(f.flashSaleEndsAt) : null,
  isBestSeller: f.isBestSeller,
  isNewArrival: f.isNewArrival,
  status,
  visibility: f.visibility,
  // Empty: made from the product.
  seoTitle: f.seoTitle.trim() || null,
  seoDescription: f.seoDescription.trim() || null,
  seoImage: f.seoImage.trim() || null,
  canonicalPath: pathOf(f.canonicalPath) || null,
  seoKeywords: keywordsOf(f.seoKeywords),
  imageLayout: layout,
});

// The order fields appear in, to scroll to the first problem.
const FIELD_ORDER = ['title', 'shortDescription', 'description', 'sku', 'brand', 'category', 'regularPrice', 'discountPrice', 'costPrice', 'stock', 'lowStockThreshold', 'images', 'tags', 'highlights', 'flashSaleEndsAt', 'seoTitle', 'seoDescription', 'seoImage', 'canonicalPath', 'seoKeywords'];

// /admin/products/new and /admin/products/:id/edit
export default function AdminProductFormPage() {
  const { id } = useParams();
  const editing = Boolean(id);
  const navigate = useNavigate();
  const { notify } = useShop();
  const formRef = useRef<HTMLFormElement>(null);

  const [form, setForm] = useState<FormState>(EMPTY);
  const [items, setItems] = useState<GalleryItem[]>([]);
  const [product, setProduct] = useState<AdminProduct | null>(null);
  const [categories, setCategories] = useState<AdminCategory[]>([]);
  const [limits, setLimits] = useState<UploadLimits>(DEFAULT_LIMITS);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(editing);
  const [saving, setSaving] = useState<ProductStatus | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [percentDraft, setPercentDraft] = useState<string | null>(null);
  const [tagDraft, setTagDraft] = useState('');
  // The photo shown in the gallery preview (null: the main photo).
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    document.title = `${editing ? 'Edit product' : 'Add product'} | ShopSphere admin`;
    categoryApi
      .adminList()
      .then((res) => setCategories(res.categories))
      .catch(() => setCategories([]));
    productAdminApi
      .settings()
      .then(({ images }) => setLimits({ maxImages: images.maxImages, maxBytes: images.maxBytes, storage: images.storage }))
      .catch(() => setLimits(DEFAULT_LIMITS));
  }, [editing]);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    productAdminApi
      .get(id)
      .then(({ product: p }) => {
        if (cancelled) return;
        setProduct(p);
        setForm(fromProduct(p));
        setItems(existingItems(p.images ?? []));
      })
      .catch((err) => !cancelled && setLoadError(readApiError(err).message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [id]);

  // Leaving with unsaved changes: the browser asks first.
  useEffect(() => {
    if (!dirty || saving) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, saving]);

  const clearError = (field: string) => {
    if (errors[field]) setErrors((er) => ({ ...er, [field]: '' }));
    setFormError('');
  };

  const set = <K extends keyof FormState>(field: K, value: FormState[K]) => {
    setForm((f) => ({ ...f, [field]: value }));
    setDirty(true);
    clearError(field);
  };

  const update = (field: keyof FormState) => (e: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    set(field, e.target.value as never);

  const toggle = (field: 'isFeatured' | 'isFlashSale' | 'isBestSeller' | 'isNewArrival') => (e: ChangeEvent<HTMLInputElement>) =>
    set(field, e.target.checked);

  const onItems = (next: GalleryItem[]) => {
    setItems(next);
    setDirty(true);
    clearError('images');
  };

  const dealEnded = form.isFlashSale && form.flashSaleEndsAt !== '' && new Date(form.flashSaleEndsAt).getTime() <= Date.now();

  // ---- Discount % <-> discount price ----
  const regular = num(form.regularPrice);
  const discount = num(form.discountPrice);
  const percent = discountPercent(regular, discount);

  const onPercent = (e: ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    setPercentDraft(value);
    const p = Number(value);
    if (value === '') set('discountPrice', '');
    else if (Number.isFinite(regular) && regular > 0 && p > 0 && p < 100) set('discountPrice', String(round2(regular * (1 - p / 100))));
  };

  // ---- Tags ----
  const addTags = (text: string) => {
    const fresh = text
      .split(',')
      .map((t) => t.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 30))
      .filter((t) => t && !form.tags.includes(t));
    if (fresh.length) set('tags', [...form.tags, ...new Set(fresh)].slice(0, MAX_TAGS));
    setTagDraft('');
  };

  const onTagKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      addTags(tagDraft);
    } else if (e.key === 'Backspace' && !tagDraft && form.tags.length) {
      set('tags', form.tags.slice(0, -1));
    }
  };

  const setHighlight = (i: number, value: string) => {
    set('highlights', form.highlights.map((h, j) => (j === i ? value : h)));
  };

  // ---- Save ----
  const submit = async (status: ProductStatus) => {
    if (saving) return; // no double submissions
    if (tagDraft.trim()) addTags(tagDraft);
    const found = validate(form, items.length, limits, status);
    setErrors(found);
    const firstBad = FIELD_ORDER.find((f) => found[f]);
    if (firstBad) {
      setFormError('Please fix the highlighted fields.');
      formRef.current?.querySelector(`[data-field="${firstBad}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    const { layout, files } = toLayout(items);
    const tags = tagDraft.trim() ? [...new Set([...form.tags, ...tagDraft.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean)])] : form.tags;
    const payload = toPayload({ ...form, tags }, status, layout, product);
    // Units may have been sold since the form was opened: the stock is only sent when it was changed here.
    const { stock, ...unchangedStock } = payload;
    setSaving(status);
    setFormError('');
    if (files.length) setProgress(0);
    try {
      const onProgress = files.length ? ({ percent: p }: { percent: number }) => setProgress(p) : undefined;
      const res = id
        ? await productAdminApi.update(id, stock === product?.stock ? unchangedStock : payload, files, onProgress)
        : await productAdminApi.create(payload, files, onProgress);
      setDirty(false);
      const saved = res.data.product;
      const done =
        status === 'draft'
          ? `“${saved.title}” was saved as a draft. It isn’t visible in the shop.`
          : editing
            ? `“${saved.title}” was updated.`
            : `“${saved.title}” was added to the store.`;
      // One toast at a time: a storage fallback note goes into the same message.
      notify(res.storage?.warning ? `${done} ${res.storage.warning}` : done, {
        title: editing ? 'Product saved' : 'Product created',
        ...(res.storage?.warning && { variant: 'warning' as const }),
      });
      navigate('/admin/products');
    } catch (err) {
      const { message, fields } = readApiError(err);
      // "price" comes back for the regular price when there is no discount.
      const mapped: FieldErrors = { ...fields, ...(fields.brandId && { brand: fields.brandId }), ...(fields.price && { regularPrice: fields.price }), ...(fields.oldPrice && { regularPrice: fields.oldPrice }) };
      setErrors(mapped);
      setFormError(message);
      setSaving(null);
      setProgress(null);
      const firstServerBad = FIELD_ORDER.find((f) => mapped[f]);
      if (firstServerBad) formRef.current?.querySelector(`[data-field="${firstServerBad}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    submit(form.status);
  };

  const primary = items.find((i) => i.primary) ?? items[0];
  const previewItem = items.find((i) => i.key === previewKey) ?? primary;
  const categoryName = useMemo(() => categories.find((c) => c.slug === form.category)?.name, [categories, form.category]);

  if (loadError) {
    return (
      <AccountPanel title="Edit product">
        <EmptyState
          icon={<AlertCircle size={26} />}
          title="Couldn’t open this product"
          action={
            <Link to="/admin/products" className="btn btn--ghost">
              Back to products
            </Link>
          }
        >
          {loadError}
        </EmptyState>
      </AccountPanel>
    );
  }

  const busy = Boolean(saving) || loading;
  const selling = Number.isFinite(discount) && discount > 0 && discount < regular ? discount : regular;
  const cost = num(form.costPrice);
  const margin = Number.isFinite(cost) && Number.isFinite(selling) && selling > 0 ? selling - cost : null;
  const stockNum = num(form.stock);
  const thresholdNum = Number.isFinite(num(form.lowStockThreshold)) ? num(form.lowStockThreshold) : 5;
  const stockStatus = Number.isInteger(stockNum) ? stockStatusOf(stockNum, thresholdNum) : null;
  const liveUrl = product && product.status === 'active' && product.isActive !== false ? productPath(product) : '';
  // What search engines and shared links will show (docs/SEO.md).
  const preview = {
    title: form.title.trim() || 'Product name',
    description: form.description,
    shortDescription: form.shortDescription,
    price: Number.isFinite(selling) ? selling : 0,
    stock: Number.isInteger(stockNum) ? stockNum : 0,
    availability: form.availability,
    seoTitle: form.seoTitle.trim(),
    seoDescription: form.seoDescription.trim(),
  };

  return (
    <AccountPanel
      title={editing ? 'Edit product' : 'Add a new product'}
      description={
        editing
          ? 'Change any detail or photo. Photos you don’t touch stay as they are.'
          : 'Fill in the details, add photos, then publish it or keep it as a draft.'
      }
      action={
        <Link to="/admin/products" className="btn btn--ghost btn--sm">
          <ArrowLeft size={15} aria-hidden="true" /> All products
        </Link>
      }
    >
      {loading ? (
        <div className="acc-skeleton-lines" aria-hidden="true">
          <span className="skeleton" />
          <span className="skeleton" />
          <span className="skeleton" />
          <span className="skeleton" />
        </div>
      ) : (
        <form ref={formRef} className="product-form admin-product-form" onSubmit={onSubmit} noValidate aria-busy={busy}>
          <div className="product-form__main">
            {formError && (
              <div className="form-alert" role="alert">
                <AlertCircle size={16} aria-hidden="true" /> <span>{formError}</span>
              </div>
            )}

            {/* ---- Basic information ---- */}
            <section className="product-form__section">
              <h3>Basic information</h3>
              <div data-field="title">
                <Field label="Product name" error={errors.title}>
                  <input value={form.title} onChange={update('title')} placeholder="e.g. Premium Cotton T-Shirt, Navy" maxLength={120} disabled={busy} />
                </Field>
              </div>
              <div data-field="shortDescription">
                <Field label="Short description" optional error={errors.shortDescription} hint={`One line for product cards and search · ${form.shortDescription.length}/300`}>
                  <input value={form.shortDescription} onChange={update('shortDescription')} placeholder="e.g. Breathable 100% cotton tee for everyday wear" maxLength={300} disabled={busy} />
                </Field>
              </div>
              <div data-field="description">
                <Field label="Description" error={errors.description} hint={`${form.description.length}/3000`}>
                  <textarea
                    rows={6}
                    value={form.description}
                    onChange={update('description')}
                    placeholder="What is it, who is it for, materials, sizes, what’s in the box…"
                    maxLength={3000}
                    disabled={busy}
                  />
                </Field>
              </div>
              <div className="account-form__grid">
                <div data-field="sku">
                  <Field label="SKU" optional error={errors.sku} hint="Stock keeping unit, unique per product">
                    <input
                      value={form.sku}
                      onChange={(e) => set('sku', e.target.value.toUpperCase().replace(/\s+/g, '-'))}
                      placeholder="e.g. TEE-NVY-M"
                      maxLength={40}
                      autoCapitalize="characters"
                      spellCheck={false}
                      disabled={busy}
                    />
                  </Field>
                </div>
                <div data-field="brand">
                  <BrandSelect label="Brand" optional value={form.brand} onChange={(brand) => set('brand', brand)} search={searchAllBrands} error={errors.brand} disabled={busy} />
                </div>
              </div>
              <div className="account-form__grid" data-field="category">
                <CategorySelect categories={categories} value={form.category} onChange={(slug) => set('category', slug)} error={errors.category} disabled={busy} />
              </div>
            </section>

            {/* ---- Pricing ---- */}
            <section className="product-form__section">
              <h3>Pricing</h3>
              <div className="account-form__grid pf-grid-3">
                <div data-field="regularPrice">
                  <Field label="Regular price (৳)" error={errors.regularPrice}>
                    <input type="number" inputMode="decimal" min={1} step="any" value={form.regularPrice} onChange={update('regularPrice')} placeholder="1500" disabled={busy} />
                  </Field>
                </div>
                <div data-field="discountPrice">
                  <Field label="Discount price (৳)" optional error={errors.discountPrice} hint="What the customer pays on sale">
                    <input
                      type="number"
                      inputMode="decimal"
                      min={1}
                      step="any"
                      value={form.discountPrice}
                      onChange={(e) => {
                        setPercentDraft(null);
                        set('discountPrice', e.target.value);
                      }}
                      placeholder="1200"
                      disabled={busy}
                    />
                  </Field>
                </div>
                <Field label="Discount (%)" optional hint={percent ? `Saves ${formatPrice(regular - discount)}` : 'Fills in the discount price'}>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={99}
                    step={1}
                    value={percentDraft ?? (percent ? String(percent) : '')}
                    onChange={onPercent}
                    onBlur={() => setPercentDraft(null)}
                    placeholder="20"
                    disabled={busy || !(regular > 0)}
                  />
                </Field>
              </div>
              <div className="account-form__grid">
                <div data-field="costPrice">
                  <Field
                    label="Cost price (৳)"
                    optional
                    tag="Admin only"
                    error={errors.costPrice}
                    hint={
                      margin !== null && form.costPrice.trim()
                        ? `Profit per unit ${formatPrice(margin)} · margin ${Math.round((margin / selling) * 100)}%`
                        : 'Never shown to customers or sellers'
                    }
                  >
                    <input type="number" inputMode="decimal" min={0} step="any" value={form.costPrice} onChange={update('costPrice')} placeholder="800" disabled={busy} />
                  </Field>
                </div>
              </div>
            </section>

            {/* ---- Inventory ---- */}
            <section className="product-form__section">
              <h3>Inventory</h3>
              <div className="account-form__grid pf-grid-3">
                <div data-field="stock">
                  <Field label="Stock quantity" error={errors.stock} hint="Units ready to ship">
                    <input type="number" inputMode="numeric" min={0} step={1} value={form.stock} onChange={update('stock')} placeholder="40" disabled={busy} />
                  </Field>
                </div>
                <div data-field="lowStockThreshold">
                  <Field label="Low stock alert" error={errors.lowStockThreshold} hint="Flag when stock falls to this">
                    <input type="number" inputMode="numeric" min={0} step={1} value={form.lowStockThreshold} onChange={update('lowStockThreshold')} disabled={busy} />
                  </Field>
                </div>
                <Field label="Availability">
                  <select value={form.availability} onChange={update('availability')} disabled={busy}>
                    {(Object.keys(AVAILABILITY_LABELS) as ProductAvailability[]).map((a) => (
                      <option key={a} value={a}>
                        {AVAILABILITY_LABELS[a]}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              <p className="pf-inline-status">
                <span>Stock status:</span>
                {stockStatus ? <StockBadge stock={stockNum} threshold={thresholdNum} /> : <span className="pf-field__hint">Enter the stock quantity</span>}
                {form.availability !== 'available' && <span className="pf-field__hint">· Customers can’t order it while it’s “{AVAILABILITY_LABELS[form.availability]}”.</span>}
              </p>
            </section>

            {/* ---- Photos ---- */}
            <section className="product-form__section" data-field="images">
              <h3>Product photos</h3>
              <p className="product-form__help">Square photos of at least 800×800 px look best. The first photo is the main one unless you pick another.</p>
              <ImageManager items={items} onChange={onItems} limits={limits} disabled={busy} progress={progress} error={errors.images} />
            </section>

            {/* ---- Additional information ---- */}
            <section className="product-form__section">
              <h3>Additional information</h3>
              <div data-field="tags">
                <Field label="Tags" optional error={errors.tags} hint={`Help customers find it in search · ${form.tags.length}/${MAX_TAGS}. Press Enter or comma to add.`}>
                  <div className={`tag-input ${busy ? 'is-disabled' : ''}`}>
                    {form.tags.map((t) => (
                      <span key={t} className="tag-input__tag">
                        {t}
                        <button type="button" onClick={() => set('tags', form.tags.filter((x) => x !== t))} aria-label={`Remove tag ${t}`} disabled={busy}>
                          <X size={12} />
                        </button>
                      </span>
                    ))}
                    <input
                      value={tagDraft}
                      onChange={(e) => setTagDraft(e.target.value)}
                      onKeyDown={onTagKey}
                      onBlur={() => tagDraft.trim() && addTags(tagDraft)}
                      placeholder={form.tags.length ? '' : 'e.g. cotton, summer'}
                      maxLength={30}
                      disabled={busy || form.tags.length >= MAX_TAGS}
                      aria-label="Add a tag"
                    />
                  </div>
                </Field>
              </div>

              <div data-field="highlights" className="pf-field">
                <span className="pf-field__label">
                  Highlights <span className="field__optional">(optional)</span>
                </span>
                <div className="highlight-list">
                  {form.highlights.map((h, i) => (
                    <div key={i} className="highlight-list__row">
                      <input
                        value={h}
                        onChange={(e) => setHighlight(i, e.target.value)}
                        placeholder={i === 0 ? 'e.g. 100% breathable cotton' : 'Another highlight'}
                        maxLength={120}
                        aria-label={`Highlight ${i + 1}`}
                        disabled={busy}
                      />
                      {form.highlights.length > 1 && (
                        <button
                          type="button"
                          className="btn btn--ghost btn--sm"
                          aria-label={`Remove highlight ${i + 1}`}
                          onClick={() => set('highlights', form.highlights.filter((_, j) => j !== i))}
                          disabled={busy}
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
                {errors.highlights && <span className="field__error">{errors.highlights}</span>}
                {form.highlights.length < MAX_HIGHLIGHTS && (
                  <button type="button" className="btn btn--ghost btn--sm pf-add" onClick={() => set('highlights', [...form.highlights, ''])} disabled={busy}>
                    <Plus size={14} aria-hidden="true" /> Add highlight
                  </button>
                )}
              </div>

              <fieldset className="pf-toggles" disabled={busy}>
                <legend className="pf-field__label">Promotion</legend>
                <label className="pf-toggle">
                  <input type="checkbox" checked={form.isFeatured} onChange={toggle('isFeatured')} />
                  <span>
                    <b>Featured product</b>
                    <small>Picked out on the home page and in featured lists</small>
                  </span>
                </label>
                <label className="pf-toggle">
                  <input type="checkbox" checked={form.isFlashSale} onChange={toggle('isFlashSale')} />
                  <span>
                    <b>Flash sale</b>
                    <small>Shown in the homepage’s Flash Deals while it has a discount price, is in stock and hasn’t ended</small>
                  </span>
                </label>
                {form.isFlashSale && (
                  <div className={`pf-field pf-deal-end ${errors.flashSaleEndsAt ? 'pf-field--error' : ''}`} data-field="flashSaleEndsAt">
                    <label className="pf-field__label" htmlFor="pf-deal-end">
                      Flash deal ends <small>(optional)</small>
                    </label>
                    <input
                      id="pf-deal-end"
                      type="datetime-local"
                      value={form.flashSaleEndsAt}
                      onChange={update('flashSaleEndsAt')}
                      aria-describedby="pf-deal-end-hint"
                      aria-invalid={Boolean(errors.flashSaleEndsAt)}
                    />
                    {errors.flashSaleEndsAt ? (
                      <span className="field__error">{errors.flashSaleEndsAt}</span>
                    ) : (
                      <small id="pf-deal-end-hint" className={`pf-hint ${dealEnded ? 'is-warning' : ''}`}>
                        {dealEnded
                          ? 'This time has passed: the product no longer shows in Flash Deals. Its price doesn’t change by itself.'
                          : !form.discountPrice.trim()
                            ? 'Add a discount price too: a flash deal without a discount isn’t shown.'
                            : 'Shoppers see a countdown to this time. Leave empty for a deal without an end.'}
                      </small>
                    )}
                  </div>
                )}
                <label className="pf-toggle">
                  <input type="checkbox" checked={form.isBestSeller} onChange={toggle('isBestSeller')} />
                  <span>
                    <b>Best seller</b>
                    <small>A “Best seller” label in the shop. The homepage’s Best Sellers come from delivered orders</small>
                  </span>
                </label>
                <label className="pf-toggle">
                  <input type="checkbox" checked={form.isNewArrival} onChange={toggle('isNewArrival')} />
                  <span>
                    <b>New arrival</b>
                    <small>A “New” label and the shop’s New arrivals filter. The homepage lists the newest products itself</small>
                  </span>
                </label>
              </fieldset>
            </section>

            {/* ---- Search engines ---- */}
            <section className="product-form__section">
              <h3>Search engines</h3>
              <p className="product-form__help">How the product looks on Google and in shared links. All optional: what you leave empty is made from the product.</p>
              <div data-field="seoTitle">
                <Field label="SEO title" optional error={errors.seoTitle} hint={`Empty: made from the product name · ${form.seoTitle.length}/70`}>
                  <input value={form.seoTitle} onChange={update('seoTitle')} placeholder="e.g. Samsung Galaxy A55 5G Price in Bangladesh" maxLength={70} disabled={busy} />
                </Field>
              </div>
              <div data-field="seoDescription">
                <Field label="SEO description" optional error={errors.seoDescription} hint={`Empty: made from the description and price · ${form.seoDescription.length}/170`}>
                  <textarea rows={2} value={form.seoDescription} onChange={update('seoDescription')} maxLength={170} disabled={busy} />
                </Field>
              </div>
              <div className="seo-preview" aria-label="Preview of the search result">
                <small>
                  {site.url.replace(/^https?:\/\//, '')}
                  {product ? productPath(product) : '/product/…'}
                </small>
                <strong>{productTitle(site, preview)}</strong>
                <p>{productDescription(site, preview)}</p>
              </div>
              <div data-field="seoImage">
                <Field label="Share image" optional error={errors.seoImage} hint="A link to a 1200×630 px picture for Facebook, WhatsApp and others. Empty: the main photo.">
                  <input type="url" value={form.seoImage} onChange={update('seoImage')} placeholder="https://…" maxLength={500} disabled={busy} />
                </Field>
              </div>
              <div data-field="canonicalPath">
                <Field
                  label="Original page"
                  optional
                  error={errors.canonicalPath}
                  hint="Only when this product is a copy of another page: search engines then list that page instead of this one. Usually empty."
                >
                  <input value={form.canonicalPath} onChange={update('canonicalPath')} placeholder="/product/…" maxLength={300} disabled={busy} />
                </Field>
              </div>
              <div data-field="seoKeywords">
                <Field label="Target keywords" tag="Admin only" optional error={errors.seoKeywords} hint={`Notes for your team, with commas between them. Never shown on the site · ${keywordsOf(form.seoKeywords).length}/${MAX_KEYWORDS}`}>
                  <input value={form.seoKeywords} onChange={update('seoKeywords')} placeholder="e.g. galaxy a55 price, 5g phone" maxLength={450} disabled={busy} />
                </Field>
              </div>
            </section>

            <div className="account-form__actions admin-product-form__actions">
              <Link to="/admin/products" className="btn btn--ghost">
                Cancel
              </Link>
              {form.status !== 'draft' && (
                <button type="button" className="btn btn--ghost" onClick={() => submit('draft')} disabled={busy}>
                  {saving === 'draft' ? <Loader2 size={16} className="spin" /> : <FileEdit size={16} aria-hidden="true" />}
                  Save as draft
                </button>
              )}
              <button type="submit" className="btn btn--primary" disabled={busy}>
                {saving && saving === form.status ? <Loader2 size={16} className="spin" /> : <Save size={16} aria-hidden="true" />}
                {saving && saving === form.status
                  ? progress !== null && progress < 100
                    ? `Uploading ${progress}%`
                    : 'Saving…'
                  : form.status === 'draft'
                    ? 'Save draft'
                    : editing
                      ? 'Save changes'
                      : form.status === 'archived'
                        ? 'Save as archived'
                        : 'Publish product'}
              </button>
            </div>
          </div>

          {/* ---- Side: publishing and the final gallery ---- */}
          <aside className="product-preview admin-product-side" aria-label="Publishing and preview">
            <div className="side-card">
              <p className="product-preview__label">Publishing</p>
              <Field label="Product status">
                <select value={form.status} onChange={update('status')} disabled={busy}>
                  <option value="active">Active: on sale in the shop</option>
                  <option value="draft">Draft: hidden, still being prepared</option>
                  <option value="archived">Archived: no longer sold</option>
                </select>
              </Field>
              <Field label="Visibility" hint={form.visibility === 'unlisted' ? 'Not in the shop or search; anyone with the link can see it.' : 'Listed in the shop and search.'}>
                <select value={form.visibility} onChange={update('visibility')} disabled={busy}>
                  <option value="public">Public</option>
                  <option value="unlisted">Unlisted (link only)</option>
                </select>
              </Field>
              <dl className="side-card__meta">
                <div>
                  <dt>
                    <CalendarClock size={13} aria-hidden="true" /> Created
                  </dt>
                  <dd>{product ? formatDateTime(product.createdAt) : 'When you save'}</dd>
                </div>
                {product && (
                  <div>
                    <dt>Last updated</dt>
                    <dd>{formatDateTime(product.updatedAt)}</dd>
                  </div>
                )}
                {product?.seller && (
                  <div>
                    <dt>Sold by</dt>
                    <dd>{product.seller.shopName}</dd>
                  </div>
                )}
              </dl>
              {liveUrl && (
                <Link to={liveUrl} className="btn btn--ghost btn--sm side-card__link" target="_blank" rel="noreferrer">
                  <ExternalLink size={14} aria-hidden="true" /> View in shop
                </Link>
              )}
            </div>

            <div className="side-card">
              <p className="product-preview__label">Gallery preview</p>
              <div className="product-preview__card">
                <div className="product-preview__image">
                  {previewItem ? (
                    <img src={previewItem.kind === 'new' ? previewItem.preview : sized(itemSrc(previewItem), 520)} alt="" />
                  ) : (
                    <span>
                      <ImageOff size={28} aria-hidden="true" />
                      No photos yet
                    </span>
                  )}
                  {percent > 0 && <em className="product-preview__off">−{percent}%</em>}
                  {previewItem && previewItem === primary && <em className="gallery-preview__main">Main photo</em>}
                </div>
                {items.length > 1 && (
                  <div className="gallery-preview__thumbs" role="tablist" aria-label="Photos">
                    {items.map((item, i) => (
                      <button
                        key={item.key}
                        type="button"
                        role="tab"
                        aria-selected={item === previewItem}
                        aria-label={`Show photo ${i + 1}`}
                        className={item === previewItem ? 'is-active' : ''}
                        onClick={() => setPreviewKey(item.key)}
                      >
                        <img src={item.kind === 'new' ? item.preview : sized(itemSrc(item), 120)} alt="" />
                      </button>
                    ))}
                  </div>
                )}
                <div className="product-preview__body">
                  <small>
                    {form.brand.name || 'No brand'}
                    {categoryName ? ` · ${categoryName}` : ''}
                  </small>
                  <strong>{form.title || 'Product name'}</strong>
                  <p>
                    <b>{Number.isFinite(selling) && selling > 0 ? formatPrice(selling) : '৳—'}</b>
                    {percent > 0 && <s>{formatPrice(regular)}</s>}
                  </p>
                  <StatusBadges status={form.status} visibility={form.visibility} featured={form.isFeatured} />
                </div>
              </div>
            </div>
          </aside>
        </form>
      )}
    </AccountPanel>
  );
}
