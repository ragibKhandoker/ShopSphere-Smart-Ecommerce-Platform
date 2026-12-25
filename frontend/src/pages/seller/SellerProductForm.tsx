import { AlertCircle, ArrowLeft, ImageOff, Loader2, Plus, Save, Trash2 } from 'lucide-react';
import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { searchActiveBrands } from '../../api/brandApi.ts';
import { sellerApi } from '../../api/sellerApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import BrandSelect, { NO_BRAND, type ChosenBrand } from '../../components/brand/BrandSelect.tsx';
import CategorySelect from '../../components/category/CategorySelect.tsx';
import Field from '../../components/common/ProductField.tsx';
import PriceCheck from '../../components/seller/PriceCheck.tsx';
import PhotoDuplicateCheck from '../../components/seller/PhotoDuplicateCheck.tsx';
import ModerationStatusPanel from '../../components/seller/ModerationStatusPanel.tsx';
import SellerStatusBanner from '../../components/seller/SellerStatusBanner.tsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useCategories } from '../../context/CategoryContext.tsx';
import { useShop } from '../../context/ShopContext.tsx';
import type { FieldErrors } from '../../types/account.ts';
import type { ProductInput, SellerProduct } from '../../types/seller.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { brandChange } from '../../utils/brands.ts';
import { formatPrice } from '../../utils/format.js';

const MAX_HIGHLIGHTS = 8;

interface FormState {
  title: string;
  brand: ChosenBrand;
  category: string;
  price: string;
  oldPrice: string;
  stock: string;
  lowStockThreshold: string;
  image: string;
  description: string;
  highlights: string[];
}

const EMPTY: FormState = {
  title: '',
  brand: NO_BRAND,
  category: '',
  price: '',
  oldPrice: '',
  stock: '',
  lowStockThreshold: '5',
  image: '',
  description: '',
  highlights: [''],
};

// Same rules as the backend (validators/productValidator.ts), checked first for instant feedback.
// `savedImage`: the photo it already has. It may be one an admin uploaded, which has no https:// link.
const validate = (f: FormState, savedImage?: string) => {
  const e: FieldErrors = {};
  const title = f.title.trim();
  if (title.length < 3 || title.length > 120) e.title = 'Product name must be 3–120 characters';
  if (!f.category) e.category = 'Choose a category';
  const price = Number(f.price);
  if (!f.price || !Number.isFinite(price) || price <= 0 || price > 10_000_000) e.price = 'Enter a price between ৳1 and ৳1,00,00,000';
  if (f.oldPrice) {
    const old = Number(f.oldPrice);
    if (!Number.isFinite(old) || old <= 0) e.oldPrice = 'Enter a valid regular price';
    else if (!e.price && old <= price) e.oldPrice = 'Regular price must be higher than the selling price';
  }
  const stock = Number(f.stock);
  if (f.stock === '' || !Number.isInteger(stock) || stock < 0 || stock > 100_000) e.stock = 'Stock must be a whole number from 0 to 100000';
  const limit = Number(f.lowStockThreshold);
  if (f.lowStockThreshold.trim() === '' || !Number.isInteger(limit) || limit < 0 || limit > 10_000) e.lowStockThreshold = 'Enter a whole number from 0 to 10000';
  if (f.image.trim() !== savedImage && !/^https?:\/\/\S+$/i.test(f.image.trim())) e.image = 'Enter an image link starting with https://';
  if (f.description.length > 3000) e.description = 'Description must be at most 3000 characters';
  if (f.highlights.some((h) => h.trim().length > 120)) e.highlights = 'Each highlight must be at most 120 characters';
  return e;
};

const toInput = (f: FormState, before: SellerProduct | null, priceExplanation = ''): ProductInput => ({
  title: f.title.trim(),
  ...brandChange(f.brand, before),
  category: f.category,
  price: Number(f.price),
  oldPrice: f.oldPrice ? Number(f.oldPrice) : null,
  stock: Number(f.stock),
  lowStockThreshold: Number(f.lowStockThreshold),
  image: f.image.trim(),
  description: f.description.trim(),
  highlights: f.highlights.map((h) => h.trim()).filter(Boolean),
  ...(priceExplanation.trim() && { priceExplanation: priceExplanation.trim() }),
});

// /seller/products/new and /seller/products/:id/edit
export default function SellerProductForm() {
  const { id } = useParams();
  const editing = Boolean(id);
  const navigate = useNavigate();
  // The page and filters of the list this was opened from.
  const backTo = `/seller/products${(useLocation().state as { list?: string } | null)?.list ?? ''}`;
  const { user } = useAuth();
  const { notify } = useShop();
  const approved = user?.seller?.status === 'approved';

  const [form, setForm] = useState<FormState>(EMPTY);
  const [product, setProduct] = useState<SellerProduct | null>(null);
  const { categories } = useCategories();
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(editing);
  const [saving, setSaving] = useState(false);
  const [imageBroken, setImageBroken] = useState(false);
  // The seller's explanation of an unusual price (docs/PRICE_ANOMALY.md); sent with the save, read by admins only.
  const [priceExplanation, setPriceExplanation] = useState('');

  useEffect(() => {
    document.title = `${editing ? 'Edit product' : 'Add product'} | Seller Center`;
  }, [editing]);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    sellerApi
      .product(id)
      .then(({ product: p }) => {
        if (cancelled) return;
        setProduct(p);
        setForm({
          title: p.title,
          brand: { id: p.brandId ?? null, name: p.brand },
          category: p.category,
          price: String(p.price),
          oldPrice: p.oldPrice ? String(p.oldPrice) : '',
          stock: String(p.stock),
          lowStockThreshold: String(p.lowStockThreshold ?? 5),
          image: p.image ?? '',
          description: p.description ?? '',
          highlights: p.highlights?.length ? p.highlights : [''],
        });
      })
      .catch((err) => !cancelled && setLoadError(readApiError(err).message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [id]);

  const update = (field: keyof FormState) => (e: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const value = e.target.value;
    setForm((f) => ({ ...f, [field]: value }));
    if (field === 'image') setImageBroken(false);
    if (errors[field]) setErrors((er) => ({ ...er, [field]: '' }));
    setFormError('');
  };

  const setHighlight = (i: number, value: string) =>
    setForm((f) => ({ ...f, highlights: f.highlights.map((h, j) => (j === i ? value : h)) }));

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const found = validate(form, product ? (product.image ?? '') : undefined);
    setErrors(found);
    if (Object.keys(found).length) {
      setFormError('Please fix the highlighted fields.');
      return;
    }
    setSaving(true);
    setFormError('');
    try {
      const data = toInput(form, product, priceExplanation);
      // Units may have been sold since the form was opened: the stock is only sent when the seller changed it.
      // The photo likewise: one an admin uploaded stays as it is.
      const { stock, image, ...rest } = data;
      const changes = { ...rest, ...(stock !== product?.stock && { stock }), ...(image !== (product?.image ?? '') && { image }) };
      const res = id ? await sellerApi.updateProduct(id, changes) : await sellerApi.createProduct(data);
      const moderation = res.moderation;
      // Listings are checked before they go live: say what happened instead of promising "live".
      if (moderation && moderation.status !== 'approved') {
        notify(`“${data.title}” was saved. ${moderation.message}`, { title: editing ? 'Product saved' : 'Product added', variant: 'info' });
        if (id) {
          // Same page: show the new review state right here.
          setProduct({ ...res.product, moderation });
          setForm((f) => ({ ...f, stock: String(res.product.stock) }));
          setSaving(false);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } else {
          navigate(`/seller/products/${res.product.id}/edit`, { replace: true });
        }
        return;
      }
      notify(editing ? `“${data.title}” was updated.` : `“${data.title}” is now live in your shop.`, {
        title: editing ? 'Product saved' : 'Product added',
      });
      navigate(backTo);
    } catch (err) {
      const { message, fields } = readApiError(err);
      setErrors({ ...fields, ...(fields.brandId && { brand: fields.brandId }) });
      setFormError(message);
      setSaving(false);
    }
  };

  if (!approved) {
    return (
      <div className="seller-page">
        {user?.seller && <SellerStatusBanner seller={user.seller} />}
        <AccountPanel title={editing ? 'Edit product' : 'Add product'}>
          <EmptyState icon={<AlertCircle size={26} />} title="Not available yet" action={<Link to="/seller" className="btn btn--ghost">Back to Seller Center</Link>}>
            You can add and edit products once an admin approves your shop.
          </EmptyState>
        </AccountPanel>
      </div>
    );
  }

  if (loadError) {
    return (
      <AccountPanel title="Edit product">
        <EmptyState icon={<AlertCircle size={26} />} title="Couldn’t open this product" action={<Link to="/seller/products" className="btn btn--ghost">Back to my products</Link>}>
          {loadError}
        </EmptyState>
      </AccountPanel>
    );
  }

  const price = Number(form.price) || 0;
  const old = Number(form.oldPrice) || 0;
  const discount = old > price && price > 0 ? Math.min(99, Math.round(((old - price) / old) * 100)) : 0;
  const busy = saving || loading;
  const categoryName = categories.find((c) => c.slug === form.category)?.name;

  return (
    <AccountPanel
      title={editing ? 'Edit product' : 'Add a new product'}
      description={
        editing
          ? 'Saved changes are checked automatically and show in the shop once the listing passes.'
          : 'Listings are checked automatically when you publish; most go live straight away.'
      }
      action={
        <Link to={backTo} className="btn btn--ghost btn--sm">
          <ArrowLeft size={15} aria-hidden="true" /> My products
        </Link>
      }
    >
      {loading ? (
        <div className="acc-skeleton-lines" aria-hidden="true">
          <span className="skeleton" />
          <span className="skeleton" />
          <span className="skeleton" />
        </div>
      ) : (
        <form className="product-form" onSubmit={onSubmit} noValidate>
          <div className="product-form__main">
            {id && product?.moderation && <ModerationStatusPanel key={product.moderation.updatedAt ?? 'none'} productId={id} summary={product.moderation} />}
            {formError && (
              <div className="form-alert" role="alert">
                <AlertCircle size={16} aria-hidden="true" /> <span>{formError}</span>
              </div>
            )}

            <section className="product-form__section">
              <h3>Basic details</h3>
              <Field label="Product name" error={errors.title}>
                <input value={form.title} onChange={update('title')} placeholder="e.g. Wireless Earbuds Pro, Black" maxLength={120} disabled={busy} />
              </Field>
              <div className="account-form__grid">
                <BrandSelect
                  label="Brand"
                  optional
                  value={form.brand}
                  onChange={(brand) => {
                    setForm((f) => ({ ...f, brand }));
                    setErrors((er) => ({ ...er, brand: '' }));
                  }}
                  search={searchActiveBrands}
                  error={errors.brand}
                  disabled={busy}
                />
                <CategorySelect
                  categories={categories}
                  value={form.category}
                  onChange={(slug) => {
                    setForm((f) => ({ ...f, category: slug }));
                    setErrors((er) => ({ ...er, category: '' }));
                  }}
                  error={errors.category}
                  disabled={busy}
                />
              </div>
              <Field label="Description" optional error={errors.description} hint={`${form.description.length}/3000`}>
                <textarea
                  rows={5}
                  value={form.description}
                  onChange={update('description')}
                  placeholder="What is it, who is it for, what’s in the box?"
                  maxLength={3000}
                  disabled={busy}
                />
              </Field>
            </section>

            <section className="product-form__section">
              <h3>Price & stock</h3>
              <div className="account-form__grid">
                <Field label="Selling price (৳)" error={errors.price}>
                  <input type="number" inputMode="decimal" min={1} step="any" value={form.price} onChange={update('price')} placeholder="1499" disabled={busy} />
                </Field>
                <Field label="Regular price (৳)" optional error={errors.oldPrice} hint="Shown crossed out">
                  <input type="number" inputMode="decimal" min={1} step="any" value={form.oldPrice} onChange={update('oldPrice')} placeholder="1999" disabled={busy} />
                </Field>
                <Field label="Stock" error={errors.stock} hint="Units ready to ship">
                  <input type="number" inputMode="numeric" min={0} step={1} value={form.stock} onChange={update('stock')} placeholder="25" disabled={busy} />
                </Field>
                <Field label="Low stock alert" error={errors.lowStockThreshold} hint="We tell you when this many or fewer are left">
                  <input type="number" inputMode="numeric" min={0} step={1} value={form.lowStockThreshold} onChange={update('lowStockThreshold')} placeholder="5" disabled={busy} />
                </Field>
              </div>
              <PriceCheck
                title={form.title}
                category={form.category}
                brand={form.brand}
                price={form.price}
                oldPrice={form.oldPrice}
                highlights={form.highlights}
                productId={id}
                explanation={priceExplanation}
                onExplanation={setPriceExplanation}
                disabled={busy}
              />
            </section>

            <section className="product-form__section">
              <h3>Photo</h3>
              <Field label="Image link" error={errors.image} hint="A direct https:// link to a clear, square product photo.">
                <input type="url" value={form.image} onChange={update('image')} placeholder="https://…/product.jpg" maxLength={500} disabled={busy} />
              </Field>
              <PhotoDuplicateCheck imageUrl={form.image} productId={id} disabled={busy} />
            </section>

            <section className="product-form__section">
              <h3>
                Highlights <span className="field__optional">(optional)</span>
              </h3>
              <p className="product-form__help">Short selling points shown on the product page, one per line.</p>
              <div className="highlight-list">
                {form.highlights.map((h, i) => (
                  <div key={i} className="highlight-list__row">
                    <input
                      value={h}
                      onChange={(e) => setHighlight(i, e.target.value)}
                      placeholder={i === 0 ? 'e.g. 30-hour battery life' : 'Another highlight'}
                      maxLength={120}
                      aria-label={`Highlight ${i + 1}`}
                      disabled={busy}
                    />
                    {form.highlights.length > 1 && (
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        aria-label={`Remove highlight ${i + 1}`}
                        onClick={() => setForm((f) => ({ ...f, highlights: f.highlights.filter((_, j) => j !== i) }))}
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
              {errors.highlights && <p className="field__error">{errors.highlights}</p>}
              {form.highlights.length < MAX_HIGHLIGHTS && (
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => setForm((f) => ({ ...f, highlights: [...f.highlights, ''] }))}>
                  <Plus size={14} aria-hidden="true" /> Add highlight
                </button>
              )}
            </section>

            <div className="account-form__actions">
              <Link to={backTo} className="btn btn--ghost">
                Cancel
              </Link>
              <button type="submit" className="btn btn--primary" disabled={busy}>
                {saving ? <Loader2 size={16} className="spin" /> : <Save size={16} aria-hidden="true" />}
                {saving ? 'Saving…' : editing ? 'Save changes' : 'Publish product'}
              </button>
            </div>
          </div>

          {/* Live preview: roughly how the product card looks in the shop. */}
          <aside className="product-preview" aria-label="Preview">
            <p className="product-preview__label">Preview</p>
            <div className="product-preview__card">
              <div className="product-preview__image">
                {form.image && !imageBroken ? (
                  <img src={form.image} alt="" onError={() => setImageBroken(true)} />
                ) : (
                  <span>
                    <ImageOff size={28} aria-hidden="true" />
                    {imageBroken ? 'Image can’t be loaded' : 'Your photo'}
                  </span>
                )}
                {discount > 0 && <em className="product-preview__off">−{discount}%</em>}
              </div>
              <div className="product-preview__body">
                <small>{form.brand.name || 'No brand'}{categoryName ? ` · ${categoryName}` : ''}</small>
                <strong>{form.title || 'Product name'}</strong>
                <p>
                  <b>{price ? formatPrice(price) : '৳—'}</b>
                  {discount > 0 && <s>{formatPrice(old)}</s>}
                </p>
                <span className={`stock-chip ${Number(form.stock) > 0 ? 'stock-chip--ok' : 'stock-chip--out'}`}>
                  {form.stock === '' ? 'Stock' : Number(form.stock) > 0 ? `${form.stock} in stock` : 'Out of stock'}
                </span>
              </div>
            </div>
            <p className="product-preview__note">Sold by {user?.seller?.shopName}</p>
          </aside>
        </form>
      )}
    </AccountPanel>
  );
}

