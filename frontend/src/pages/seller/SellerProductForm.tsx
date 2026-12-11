import { AlertCircle, ArrowLeft, ImageOff, Loader2, Plus, Save, Trash2 } from 'lucide-react';
import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../../api/client.js';
import { sellerApi } from '../../api/sellerApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import SellerStatusBanner from '../../components/seller/SellerStatusBanner.tsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useShop } from '../../context/ShopContext.tsx';
import type { FieldErrors } from '../../types/account.ts';
import type { ProductInput } from '../../types/seller.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { formatPrice } from '../../utils/format.js';

const MAX_HIGHLIGHTS = 8;

interface FormState {
  title: string;
  brand: string;
  category: string;
  price: string;
  oldPrice: string;
  stock: string;
  image: string;
  description: string;
  highlights: string[];
}

const EMPTY: FormState = {
  title: '',
  brand: '',
  category: '',
  price: '',
  oldPrice: '',
  stock: '',
  image: '',
  description: '',
  highlights: [''],
};

// Same rules as the backend (validators/productValidator.ts), checked first for instant feedback.
const validate = (f: FormState) => {
  const e: FieldErrors = {};
  const title = f.title.trim();
  if (title.length < 3 || title.length > 120) e.title = 'Product name must be 3–120 characters';
  if (!f.brand.trim() || f.brand.trim().length > 40) e.brand = 'Brand must be 1–40 characters';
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
  if (!/^https?:\/\/\S+$/i.test(f.image.trim())) e.image = 'Enter an image link starting with https://';
  if (f.description.length > 3000) e.description = 'Description must be at most 3000 characters';
  if (f.highlights.some((h) => h.trim().length > 120)) e.highlights = 'Each highlight must be at most 120 characters';
  return e;
};

const toInput = (f: FormState): ProductInput => ({
  title: f.title.trim(),
  brand: f.brand.trim(),
  category: f.category,
  price: Number(f.price),
  oldPrice: f.oldPrice ? Number(f.oldPrice) : null,
  stock: Number(f.stock),
  image: f.image.trim(),
  description: f.description.trim(),
  highlights: f.highlights.map((h) => h.trim()).filter(Boolean),
});

// /seller/products/new and /seller/products/:id/edit
export default function SellerProductForm() {
  const { id } = useParams();
  const editing = Boolean(id);
  const navigate = useNavigate();
  const { user } = useAuth();
  const { notify } = useShop();
  const approved = user?.seller?.status === 'approved';

  const [form, setForm] = useState<FormState>(EMPTY);
  const [categories, setCategories] = useState<{ slug: string; name: string }[]>([]);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(editing);
  const [saving, setSaving] = useState(false);
  const [imageBroken, setImageBroken] = useState(false);

  useEffect(() => {
    document.title = `${editing ? 'Edit product' : 'Add product'} | Seller Center`;
    api
      .getCategories()
      .then((list: { slug: string; name: string }[]) => setCategories(list))
      .catch(() => setCategories([]));
  }, [editing]);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    sellerApi
      .product(id)
      .then(({ product: p }) => {
        if (cancelled) return;
        setForm({
          title: p.title,
          brand: p.brand,
          category: p.category,
          price: String(p.price),
          oldPrice: p.oldPrice ? String(p.oldPrice) : '',
          stock: String(p.stock),
          image: p.image,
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
    const found = validate(form);
    setErrors(found);
    if (Object.keys(found).length) {
      setFormError('Please fix the highlighted fields.');
      return;
    }
    setSaving(true);
    setFormError('');
    try {
      const data = toInput(form);
      if (id) await sellerApi.updateProduct(id, data);
      else await sellerApi.createProduct(data);
      notify(editing ? `“${data.title}” was updated.` : `“${data.title}” is now live in your shop.`, {
        title: editing ? 'Product saved' : 'Product added',
      });
      navigate('/seller/products');
    } catch (err) {
      const { message, fields } = readApiError(err);
      setErrors(fields);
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
  const discount = old > price && price > 0 ? Math.round(((old - price) / old) * 100) : 0;
  const busy = saving || loading;
  const categoryName = categories.find((c) => c.slug === form.category)?.name;

  return (
    <AccountPanel
      title={editing ? 'Edit product' : 'Add a new product'}
      description={editing ? 'Changes show in the shop as soon as you save.' : 'It goes live in the shop as soon as you save.'}
      action={
        <Link to="/seller/products" className="btn btn--ghost btn--sm">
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
                <Field label="Brand" error={errors.brand}>
                  <input value={form.brand} onChange={update('brand')} placeholder="e.g. SoundCore" maxLength={40} disabled={busy} />
                </Field>
                <Field label="Category" error={errors.category}>
                  <select value={form.category} onChange={update('category')} disabled={busy || !categories.length}>
                    <option value="">{categories.length ? 'Choose a category' : 'Loading…'}</option>
                    {categories.map((c) => (
                      <option key={c.slug} value={c.slug}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </Field>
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
              <div className="account-form__grid pf-grid-3">
                <Field label="Selling price (৳)" error={errors.price}>
                  <input type="number" inputMode="decimal" min={1} step="any" value={form.price} onChange={update('price')} placeholder="1499" disabled={busy} />
                </Field>
                <Field label="Regular price (৳)" optional error={errors.oldPrice} hint="Shown crossed out">
                  <input type="number" inputMode="decimal" min={1} step="any" value={form.oldPrice} onChange={update('oldPrice')} placeholder="1999" disabled={busy} />
                </Field>
                <Field label="Stock" error={errors.stock} hint="Units ready to ship">
                  <input type="number" inputMode="numeric" min={0} step={1} value={form.stock} onChange={update('stock')} placeholder="25" disabled={busy} />
                </Field>
              </div>
            </section>

            <section className="product-form__section">
              <h3>Photo</h3>
              <Field label="Image link" error={errors.image} hint="A direct https:// link to a clear, square product photo.">
                <input type="url" value={form.image} onChange={update('image')} placeholder="https://…/product.jpg" maxLength={500} disabled={busy} />
              </Field>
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
              <Link to="/seller/products" className="btn btn--ghost">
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
                <small>{form.brand || 'Brand'}{categoryName ? ` · ${categoryName}` : ''}</small>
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

function Field({
  label,
  error,
  hint,
  optional,
  children,
}: {
  label: string;
  error?: string;
  hint?: string;
  optional?: boolean;
  children: React.ReactElement;
}) {
  return (
    <label className={`pf-field ${error ? 'pf-field--error' : ''}`}>
      <span className="pf-field__label">
        {label} {optional && <span className="field__optional">(optional)</span>}
      </span>
      {children}
      {error ? (
        <span className="field__error" role="alert">
          {error}
        </span>
      ) : (
        hint && <span className="pf-field__hint">{hint}</span>
      )}
    </label>
  );
}
