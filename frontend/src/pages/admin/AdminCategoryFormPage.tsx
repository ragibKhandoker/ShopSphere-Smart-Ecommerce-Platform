import { AlertCircle, ArrowLeft, ExternalLink, ImagePlus, Loader2, RotateCcw, Save, Trash2, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { categorySeo } from '../../../seo/pages.mjs';
import { categoryApi } from '../../api/categoryApi.ts';
import { productAdminApi } from '../../api/productAdminApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import CategoryImage from '../../components/category/CategoryImage.tsx';
import Field from '../../components/common/ProductField.tsx';
import { site } from '../../config/seo.ts';
import { useCategories } from '../../context/CategoryContext.tsx';
import { useShop } from '../../context/ShopContext.tsx';
import type { AdminCategory, CategoryPayload } from '../../types/category.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { categoryUrl, optionLabel, slugify } from '../../utils/categories.ts';
import { ACCEPT_ATTR, checkFiles, DEFAULT_LIMITS, formatBytes } from '../../utils/productImages.ts';

type FieldErrors = Partial<Record<string, string>>;

interface FormState {
  name: string;
  slug: string;
  description: string;
  parentId: string;
  displayOrder: string;
  isActive: boolean;
  seoTitle: string;
  seoDescription: string;
}

const EMPTY: FormState = { name: '', slug: '', description: '', parentId: '', displayOrder: '0', isActive: true, seoTitle: '', seoDescription: '' };

// In page order, to scroll to the first problem.
const FIELD_ORDER = ['name', 'slug', 'description', 'parentId', 'displayOrder', 'image', 'seoTitle', 'seoDescription'];
const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** After every category already under that parent. */
const lastOrder = (all: AdminCategory[], parentId: string) =>
  String(Math.min(9999, Math.max(0, ...all.filter((c) => (c.parentId ?? '') === parentId).map((c) => c.displayOrder)) + 1));

// Quick feedback; the server checks everything again (validators/categoryValidator.ts).
const validate = (f: FormState) => {
  const e: FieldErrors = {};
  const name = f.name.trim();
  if (name.length < 2 || name.length > 60) e.name = 'Category name must be 2–60 characters';
  else if (!f.slug && !slugify(name)) e.slug = 'Type a slug in English letters for this name, e.g. mens-fashion';
  if (f.slug && !SLUG_RE.test(f.slug)) e.slug = 'Use lowercase letters, numbers and single dashes, e.g. mens-fashion';
  const order = Number(f.displayOrder);
  if (f.displayOrder.trim() === '' || !Number.isInteger(order) || order < 0 || order > 9999) e.displayOrder = 'Enter a whole number from 0 to 9999';
  return e;
};

// /admin/categories/new (?parent=<id> preselects the parent) and /admin/categories/:id/edit
export default function AdminCategoryFormPage() {
  const { id } = useParams();
  const editing = Boolean(id);
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { notify } = useShop();
  const { reload: reloadMenus } = useCategories();
  const formRef = useRef<HTMLFormElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const [all, setAll] = useState<AdminCategory[]>([]);
  const [maxLevels, setMaxLevels] = useState(4);
  const [maxBytes, setMaxBytes] = useState(DEFAULT_LIMITS.maxBytes);
  const [form, setForm] = useState<FormState>(() => ({ ...EMPTY, parentId: params.get('parent') ?? '' }));
  // Until the slug is typed by hand it follows the name (new categories only).
  const [slugEdited, setSlugEdited] = useState(false);
  // The same for the order: last in its group until typed.
  const [orderEdited, setOrderEdited] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState('');
  const [removeImage, setRemoveImage] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  const current = useMemo(() => all.find((c) => c.id === id) ?? null, [all, id]);

  useEffect(() => {
    document.title = `${editing ? 'Edit category' : 'Add category'} | ShopSphere admin`;
    let cancelled = false;
    setLoading(true);
    categoryApi
      .adminList()
      .then((res) => {
        if (cancelled) return;
        setAll(res.categories);
        setMaxLevels(res.maxLevels);
        if (!id) {
          setForm((f) => ({ ...f, displayOrder: lastOrder(res.categories, f.parentId) }));
          return;
        }
        const c = res.categories.find((x) => x.id === id);
        if (!c) {
          setLoadError('It may have been deleted.');
          return;
        }
        setForm({
          name: c.name,
          slug: c.slug,
          description: c.description,
          parentId: c.parentId ?? '',
          displayOrder: String(c.displayOrder),
          isActive: c.isActive,
          seoTitle: c.seoTitle,
          seoDescription: c.seoDescription,
        });
      })
      .catch((err) => !cancelled && setLoadError(readApiError(err).message))
      .finally(() => !cancelled && setLoading(false));
    productAdminApi
      .settings()
      .then(({ images }) => !cancelled && setMaxBytes(images.maxBytes))
      .catch(() => {}); // the default limit stays
    return () => {
      cancelled = true;
    };
  }, [editing, id]);

  useEffect(() => {
    if (!file) {
      setPreview('');
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  // Leaving with unsaved changes: the browser asks first.
  useEffect(() => {
    if (!dirty || saving) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, saving]);

  // A category can't go below itself or its own sub-categories, nor end up too deep.
  const parents = useMemo(() => {
    const below = current ? all.filter((c) => c.path.startsWith(`${current.path}/`)) : [];
    const height = current ? Math.max(current.level, ...below.map((c) => c.level)) - current.level + 1 : 1;
    const excluded = new Set([current?.id, ...below.map((c) => c.id)]);
    return all.filter((c) => !excluded.has(c.id) && c.level + height <= maxLevels);
  }, [all, current, maxLevels]);

  const set = <K extends keyof FormState>(field: K, value: FormState[K]) => {
    setForm((f) => ({ ...f, [field]: value }));
    setErrors((e) => ({ ...e, [field]: '' }));
    setFormError('');
    setDirty(true);
  };
  const update =
    (field: 'description' | 'seoTitle' | 'seoDescription') =>
    (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      set(field, e.target.value);

  const onName = (e: ChangeEvent<HTMLInputElement>) => {
    set('name', e.target.value);
    if (!editing && !slugEdited) set('slug', slugify(e.target.value));
  };

  const onSlug = (e: ChangeEvent<HTMLInputElement>) => {
    setSlugEdited(true);
    set('slug', e.target.value.toLowerCase().replace(/[\s_]+/g, '-'));
  };

  const onParent = (e: ChangeEvent<HTMLSelectElement>) => {
    set('parentId', e.target.value);
    if (!editing && !orderEdited) set('displayOrder', lastOrder(all, e.target.value));
  };

  const onOrder = (e: ChangeEvent<HTMLInputElement>) => {
    setOrderEdited(true);
    set('displayOrder', e.target.value);
  };

  const pick = (files: FileList | null) => {
    const picked = files?.[0];
    if (!picked) return;
    const { errors: problems } = checkFiles([picked], [], { maxImages: 1, maxBytes });
    setErrors((e) => ({ ...e, image: problems[0] ?? '' }));
    if (problems.length) return;
    setFile(picked);
    setRemoveImage(false);
    setDirty(true);
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (!saving) pick(e.dataTransfer.files);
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

    const payload: CategoryPayload = {
      name: form.name.trim(),
      // Left out while untouched: the server then picks a free one (or keeps the old one).
      ...(slugEdited && form.slug && form.slug !== current?.slug && { slug: form.slug }),
      description: form.description.trim(),
      parentId: form.parentId || null,
      isActive: form.isActive,
      displayOrder: Number(form.displayOrder),
      seoTitle: form.seoTitle.trim(),
      seoDescription: form.seoDescription.trim(),
      ...(removeImage && !file && { image: '' as const }),
    };
    setSaving(true);
    setFormError('');
    try {
      const res = id ? await categoryApi.update(id, payload, file) : await categoryApi.create(payload, file);
      setDirty(false);
      await reloadMenus();
      const warning = res.storage?.warning;
      notify(warning ? `${res.message} ${warning}` : res.message, {
        title: editing ? 'Category saved' : 'Category created',
        ...(warning && { variant: 'warning' as const }),
      });
      navigate('/admin/categories');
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
      <AccountPanel title={editing ? 'Edit category' : 'Add a category'}>
        <EmptyState
          icon={<AlertCircle size={26} />}
          title="Couldn’t open this category"
          action={
            <Link to="/admin/categories" className="btn btn--ghost">
              Back to categories
            </Link>
          }
        >
          {loadError}
        </EmptyState>
      </AccountPanel>
    );
  }

  const busy = saving || loading;
  const savedImage = removeImage ? '' : (current?.image ?? '');
  const parent = all.find((c) => c.id === form.parentId);
  // An emptied slug keeps the old one when editing.
  const slug = form.slug || current?.slug || slugify(form.name) || '…';
  const link = `/category/${parent ? `${parent.path}/` : ''}${slug}`;
  const slugChanges = Boolean(current && slug !== current.slug);
  const name = form.name.trim();
  // What the category's page will say (docs/SEO.md).
  const seo = categorySeo(site, {
    category: { name: name || 'Category name', path: '', productCount: 1, description: form.description.trim(), seoTitle: form.seoTitle.trim(), seoDescription: form.seoDescription.trim() },
    breadcrumbs: [],
  });

  return (
    <AccountPanel
      title={editing ? 'Edit category' : 'Add a category'}
      description="Changes show in the shop’s menus and category pages as soon as you save."
      action={
        <Link to="/admin/categories" className="btn btn--ghost btn--sm">
          <ArrowLeft size={15} aria-hidden="true" /> All categories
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
                <Field label="Category name" error={errors.name}>
                  <input value={form.name} onChange={onName} placeholder="e.g. Mobiles" maxLength={60} disabled={busy} />
                </Field>
              </div>
              <div data-field="slug">
                <Field label="Slug" error={errors.slug} hint={`Link: ${link}`}>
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
                <Field label="Description" optional error={errors.description} hint={`Shown at the top of the category page · ${form.description.length}/500`}>
                  <textarea
                    rows={3}
                    value={form.description}
                    onChange={update('description')}
                    placeholder="e.g. Smartphones from every major brand, with official warranty."
                    maxLength={500}
                    disabled={busy}
                  />
                </Field>
              </div>
              <div className="account-form__grid">
                <div data-field="parentId">
                  <Field label="Parent category" error={errors.parentId} hint={`Up to ${maxLevels} levels`}>
                    <select value={form.parentId} onChange={onParent} disabled={busy}>
                      <option value="">None (main category)</option>
                      {parents.map((c) => (
                        <option key={c.id} value={c.id}>
                          {optionLabel(c.name, c.level)}
                          {c.visible ? '' : ' (hidden)'}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
                <div data-field="displayOrder">
                  <Field label="Display order" error={errors.displayOrder} hint="Lower numbers come first">
                    <input type="number" inputMode="numeric" min={0} step={1} value={form.displayOrder} onChange={onOrder} disabled={busy} />
                  </Field>
                </div>
              </div>
            </section>

            <section className="product-form__section" data-field="image">
              <h3>Picture</h3>
              <div
                className={`cat-form__image ${dragging ? 'is-active' : ''}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={onDrop}
              >
                {preview ? <img src={preview} alt="New category picture" /> : <CategoryImage image={savedImage} size={128} />}
                <div>
                  <p>{file ? file.name : savedImage ? 'Current picture' : 'No picture yet'}</p>
                  <small>JPG, PNG or WEBP, up to {formatBytes(maxBytes)}. A square photo of at least 600×600 px looks best.</small>
                  <div className="cat-form__image-actions">
                    <button type="button" className="btn btn--ghost btn--sm" onClick={() => fileRef.current?.click()} disabled={busy}>
                      <ImagePlus size={15} aria-hidden="true" /> {file || savedImage ? 'Change picture' : 'Choose a picture'}
                    </button>
                    {(file || removeImage) && (
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        onClick={() => {
                          setFile(null);
                          setRemoveImage(false);
                        }}
                        disabled={busy}
                      >
                        <RotateCcw size={14} aria-hidden="true" /> Undo
                      </button>
                    )}
                    {!file && savedImage && (
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm admin-table__cancel"
                        onClick={() => {
                          setRemoveImage(true);
                          setDirty(true);
                        }}
                        disabled={busy}
                      >
                        <Trash2 size={14} aria-hidden="true" /> Remove
                      </button>
                    )}
                  </div>
                </div>
                <input
                  ref={fileRef}
                  type="file"
                  accept={ACCEPT_ATTR}
                  hidden
                  onChange={(e) => {
                    pick(e.target.files);
                    e.target.value = ''; // the same file can be picked again
                  }}
                />
              </div>
              {errors.image && (
                <p className="field__error" role="alert">
                  {errors.image}
                </p>
              )}
            </section>

            <section className="product-form__section">
              <h3>Search engines</h3>
              <div data-field="seoTitle">
                <Field label="SEO title" optional error={errors.seoTitle} hint={`Empty: made from the name · ${form.seoTitle.length}/70`}>
                  <input value={form.seoTitle} onChange={update('seoTitle')} placeholder="e.g. Buy Mobile Phones Online in Bangladesh" maxLength={70} disabled={busy} />
                </Field>
              </div>
              <div data-field="seoDescription">
                <Field label="SEO description" optional error={errors.seoDescription} hint={`Empty: uses the description · ${form.seoDescription.length}/170`}>
                  <textarea rows={2} value={form.seoDescription} onChange={update('seoDescription')} maxLength={170} disabled={busy} />
                </Field>
              </div>
              <div className="seo-preview">
                <small>
                  {window.location.host}
                  {link}
                </small>
                <strong>{seo.title}</strong>
                <p>{seo.description}</p>
              </div>
            </section>

            <div className="account-form__actions admin-product-form__actions">
              <Link to="/admin/categories" className="btn btn--ghost">
                Cancel
              </Link>
              <button type="submit" className="btn btn--primary" disabled={busy}>
                {saving ? <Loader2 size={16} className="spin" /> : <Save size={16} aria-hidden="true" />}
                {saving ? 'Saving…' : editing ? 'Save changes' : 'Create category'}
              </button>
            </div>
          </div>

          <aside className="product-preview admin-product-side" aria-label="Status">
            <div className="side-card cat-form__status">
              <p className="product-preview__label">Status</p>
              <button type="button" role="switch" aria-checked={form.isActive} aria-label="Category is active" className="switch-btn" onClick={() => set('isActive', !form.isActive)} disabled={busy}>
                <span className="switch-btn__track" />
                {form.isActive ? 'Active' : 'Inactive'}
              </button>
              <p>
                {!form.isActive
                  ? 'Hidden from the menus, along with any sub-categories. Its products can still be found in the shop and search.'
                  : parent && !parent.visible
                    ? `Hidden for now, because ${parent.name} isn’t shown in the shop.`
                    : 'Shown in the menus, with its own page.'}
              </p>
              {current?.visible && (
                <Link to={categoryUrl(current)} className="btn btn--ghost btn--sm side-card__link" target="_blank" rel="noreferrer">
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
