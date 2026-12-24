import { AlertCircle, ArrowLeft, ExternalLink, Loader2, Save, TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { brandSeo } from '../../../seo/pages.mjs';
import { brandApi } from '../../api/brandApi.ts';
import { productAdminApi } from '../../api/productAdminApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import BrandPhotoField from '../../components/brand/BrandPhotoField.tsx';
import Field from '../../components/common/ProductField.tsx';
import { site } from '../../config/seo.ts';
import { useShop } from '../../context/ShopContext.tsx';
import type { AdminBrand, BrandPayload } from '../../types/brand.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { brandUrl } from '../../utils/brands.ts';
import { productCountText, slugify } from '../../utils/categories.ts';
import { DEFAULT_LIMITS } from '../../utils/productImages.ts';

type FieldErrors = Partial<Record<string, string>>;

interface FormState {
  name: string;
  slug: string;
  description: string;
  website: string;
  isActive: boolean;
}

const EMPTY: FormState = { name: '', slug: '', description: '', website: '', isActive: true };
const KINDS = ['logo', 'banner'] as const;
const NO_PHOTO: { file: File | null; removed: boolean } = { file: null, removed: false };
const NO_PHOTOS = { logo: NO_PHOTO, banner: NO_PHOTO };

// In page order, to scroll to the first problem.
const FIELD_ORDER = ['name', 'slug', 'description', 'website', 'logo', 'banner'];
const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const MAX_DESCRIPTION = 1000;

// Quick feedback; the server checks everything again (validators/brandValidator.ts).
const validate = (f: FormState) => {
  const e: FieldErrors = {};
  if (!f.name.trim()) e.name = 'Enter the brand’s name';
  else if (!f.slug && !slugify(f.name)) e.slug = 'Type a slug in English letters for this name, e.g. samsung';
  if (f.slug && !SLUG_RE.test(f.slug)) e.slug = 'Use lowercase letters, numbers and single dashes, e.g. samsung';
  if (f.website.trim() && !/^https?:\/\/\S+$/i.test(f.website.trim())) e.website = 'Enter the full address, starting with https://';
  return e;
};

// /admin/brands/new and /admin/brands/:id/edit
export default function AdminBrandFormPage() {
  const { id } = useParams();
  const editing = Boolean(id);
  const navigate = useNavigate();
  const { notify } = useShop();
  const formRef = useRef<HTMLFormElement>(null);

  const [current, setCurrent] = useState<AdminBrand | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY);
  // Until the slug is typed by hand it follows the name (new brands only).
  const [slugEdited, setSlugEdited] = useState(false);
  const [photos, setPhotos] = useState(NO_PHOTOS);
  const [maxBytes, setMaxBytes] = useState(DEFAULT_LIMITS.maxBytes);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(editing);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    document.title = `${editing ? 'Edit brand' : 'Add brand'} | ShopSphere admin`;
    let cancelled = false;
    productAdminApi
      .settings()
      .then(({ images }) => !cancelled && setMaxBytes(images.maxBytes))
      .catch(() => {}); // the default limit stays
    if (id) {
      setLoading(true);
      brandApi
        .adminGet(id)
        .then(({ brand: b }) => {
          if (cancelled) return;
          setCurrent(b);
          setForm({ name: b.name, slug: b.slug, description: b.description, website: b.website, isActive: b.isActive });
        })
        .catch((err) => !cancelled && setLoadError(readApiError(err).message))
        .finally(() => !cancelled && setLoading(false));
    }
    return () => {
      cancelled = true;
    };
  }, [editing, id]);

  // Leaving with unsaved changes: the browser asks first.
  useEffect(() => {
    if (!dirty || saving) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, saving]);

  const set = <K extends keyof FormState>(field: K, value: FormState[K]) => {
    setForm((f) => ({ ...f, [field]: value }));
    setErrors((e) => ({ ...e, [field]: '' }));
    setFormError('');
    setDirty(true);
  };
  const onName = (e: ChangeEvent<HTMLInputElement>) => {
    set('name', e.target.value);
    if (!editing && !slugEdited) set('slug', slugify(e.target.value));
  };
  const onSlug = (e: ChangeEvent<HTMLInputElement>) => {
    setSlugEdited(true);
    set('slug', e.target.value.toLowerCase().replace(/[\s_]+/g, '-'));
  };

  const showFirstProblem = (found: FieldErrors) => {
    const first = FIELD_ORDER.find((f) => found[f]);
    if (first) formRef.current?.querySelector(`[data-field="${first}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return Boolean(first);
  };

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return; // no double submissions
    const found = validate(form);
    setErrors(found);
    if (showFirstProblem(found)) {
      setFormError('Please fix the highlighted fields.');
      return;
    }

    const payload: BrandPayload = {
      name: form.name.trim(),
      // Left out while untouched: the server then picks a free one (or keeps the old one).
      ...(slugEdited && form.slug && form.slug !== current?.slug && { slug: form.slug }),
      description: form.description.trim(),
      website: form.website.trim(),
      isActive: form.isActive,
      ...(photos.logo.removed && { logo: '' }),
      ...(photos.banner.removed && { banner: '' }),
    };
    const files = { logo: photos.logo.file, banner: photos.banner.file };
    setSaving(true);
    setFormError('');
    try {
      const res = id ? await brandApi.update(id, payload, files) : await brandApi.create(payload, files);
      setDirty(false);
      const warning = res.storage?.warning;
      notify(warning ? `${res.message} ${warning}` : res.message, {
        title: editing ? 'Brand saved' : 'Brand created',
        ...(warning && { variant: 'warning' as const }),
      });
      navigate('/admin/brands');
    } catch (err) {
      const { message, fields } = readApiError(err);
      setErrors(fields);
      setFormError(message);
      setSaving(false);
      showFirstProblem(fields);
    }
  };

  if (loadError) {
    return (
      <AccountPanel title="Edit brand">
        <EmptyState
          icon={<AlertCircle size={26} />}
          title="Couldn’t open this brand"
          action={
            <Link to="/admin/brands" className="btn btn--ghost">
              Back to brands
            </Link>
          }
        >
          {loadError}
        </EmptyState>
      </AccountPanel>
    );
  }

  const busy = saving || loading;
  // An emptied slug keeps the old one when editing.
  const slug = form.slug || current?.slug || slugify(form.name) || '…';
  const slugChanges = Boolean(current && slug !== current.slug);
  const nameChanges = Boolean(current && form.name.trim() && form.name.trim() !== current.name && current.totalProductCount);
  const seo = brandSeo(site, { name: form.name.trim() || 'Brand name', slug, description: form.description, productCount: 1 });

  return (
    <AccountPanel
      title={editing ? 'Edit brand' : 'Add a brand'}
      description="Changes show on the brand’s page as soon as you save."
      action={
        <Link to="/admin/brands" className="btn btn--ghost btn--sm">
          <ArrowLeft size={15} aria-hidden="true" /> All brands
        </Link>
      }
    >
      {loading ? (
        <div className="acc-skeleton-lines" aria-busy="true" aria-label="Loading">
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

            <section className="product-form__section">
              <h3>Details</h3>
              <div data-field="name">
                <Field
                  label="Brand name"
                  error={errors.name}
                  hint={nameChanges && current ? `Its ${productCountText(current.totalProductCount)} will show the new name too` : undefined}
                >
                  <input value={form.name} onChange={onName} placeholder="e.g. Samsung" maxLength={40} disabled={busy} />
                </Field>
              </div>
              <div data-field="slug">
                <Field label="Slug" error={errors.slug} hint={`Link: ${brandUrl(slug)}`}>
                  <input
                    value={form.slug}
                    onChange={onSlug}
                    placeholder={current?.slug ?? 'Made from the name'}
                    maxLength={80}
                    spellCheck={false}
                    autoCapitalize="none"
                    disabled={busy}
                  />
                </Field>
                {slugChanges && (
                  <p className="cat-form__warn">
                    <TriangleAlert size={15} aria-hidden="true" />
                    <span>The page moves to this new link, and links people saved to the old one stop working.</span>
                  </p>
                )}
              </div>
              <div data-field="description">
                <Field
                  label="Description"
                  optional
                  error={errors.description}
                  hint={`Shown at the top of the brand’s page · ${form.description.length}/${MAX_DESCRIPTION}`}
                >
                  <textarea
                    rows={4}
                    value={form.description}
                    onChange={(e) => set('description', e.target.value)}
                    placeholder="Who they are and what they’re known for."
                    maxLength={MAX_DESCRIPTION}
                    disabled={busy}
                  />
                </Field>
              </div>
              <div data-field="website">
                <Field label="Official website" optional error={errors.website}>
                  <input
                    type="url"
                    value={form.website}
                    onChange={(e) => set('website', e.target.value)}
                    placeholder="https://www.samsung.com"
                    maxLength={500}
                    disabled={busy}
                  />
                </Field>
              </div>
            </section>

            <section className="product-form__section">
              <h3>Pictures</h3>
              {KINDS.map((kind) => (
                <BrandPhotoField
                  key={kind}
                  kind={kind}
                  saved={current?.[kind] ?? ''}
                  {...photos[kind]}
                  maxBytes={maxBytes}
                  error={errors[kind]}
                  disabled={busy}
                  onChange={({ problem, ...photo }) => {
                    setErrors((e) => ({ ...e, [kind]: problem ?? '' }));
                    if (problem) return;
                    setPhotos((p) => ({ ...p, [kind]: photo }));
                    setDirty(true);
                  }}
                />
              ))}
            </section>

            <section className="product-form__section">
              <h3>In search results</h3>
              <div className="seo-preview">
                <small>
                  {window.location.host}
                  {brandUrl(slug)}
                </small>
                <strong>{seo.title}</strong>
                <p>{seo.description}</p>
              </div>
            </section>

            <div className="account-form__actions admin-product-form__actions">
              <Link to="/admin/brands" className="btn btn--ghost">
                Cancel
              </Link>
              <button type="submit" className="btn btn--primary" disabled={busy}>
                {saving ? <Loader2 size={16} className="spin" /> : <Save size={16} aria-hidden="true" />}
                {saving ? 'Saving…' : editing ? 'Save changes' : 'Create brand'}
              </button>
            </div>
          </div>

          <aside className="product-preview admin-product-side" aria-label="Status">
            <div className="side-card cat-form__status">
              <p className="product-preview__label">Status</p>
              <button
                type="button"
                role="switch"
                aria-checked={form.isActive}
                aria-label="Brand is active"
                className="switch-btn"
                onClick={() => set('isActive', !form.isActive)}
                disabled={busy}
              >
                <span className="switch-btn__track" />
                {form.isActive ? 'Active' : 'Inactive'}
              </button>
              <p>
                {form.isActive
                  ? 'Has its own page, and sellers can choose it for their products.'
                  : 'Customers don’t see its page or find it in the brand list. Its products stay in the shop.'}
              </p>
              {current?.isActive && (
                <Link to={brandUrl(current.slug)} className="btn btn--ghost btn--sm side-card__link" target="_blank" rel="noreferrer">
                  <ExternalLink size={14} aria-hidden="true" /> View in shop
                </Link>
              )}
            </div>
          </aside>
        </form>
      )}
    </AccountPanel>
  );
}
