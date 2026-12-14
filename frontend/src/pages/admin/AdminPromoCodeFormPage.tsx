import { AlertCircle, ArrowLeft, Loader2, Save, WandSparkles } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { categoryApi } from '../../api/categoryApi.ts';
import { promoCodeApi } from '../../api/promoCodeApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import PromoProductPicker from '../../components/admin/PromoProductPicker.tsx';
import PromoSellerPicker from '../../components/admin/PromoSellerPicker.tsx';
import Field from '../../components/common/ProductField.tsx';
import { useShop } from '../../context/ShopContext.tsx';
import type { AdminCategory } from '../../types/category.ts';
import type { PromoCode, PromoCodeInput, PromoCodeType } from '../../types/coupon.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { PROMO_TYPE_LABELS, promoDateInput } from '../../utils/coupon.ts';

type FieldErrors = Partial<Record<string, string>>;

/** Number fields as typed; '' means no limit. */
interface FormState {
  code: string;
  description: string;
  type: PromoCodeType;
  value: string;
  maxDiscount: string;
  minPurchase: string;
  startDate: string;
  endDate: string;
  usageLimit: string;
  perCustomerLimit: string;
  newCustomersOnly: boolean;
  enabled: boolean;
  /** For every product, or only for the chosen categories, products and shops. */
  everything: boolean;
  categories: string[];
  products: PromoCode['products'];
  sellers: PromoCode['sellers'];
}

const EMPTY: FormState = {
  code: '',
  description: '',
  type: 'percentage',
  value: '',
  maxDiscount: '',
  minPurchase: '',
  startDate: '',
  endDate: '',
  usageLimit: '',
  perCustomerLimit: '1',
  newCustomersOnly: false,
  enabled: true,
  everything: true,
  categories: [],
  products: [],
  sellers: [],
};

const text = (n: number | null) => (n === null ? '' : String(n));
const toForm = (p: PromoCode): FormState => ({
  code: p.code,
  description: p.description,
  type: p.type,
  value: p.type === 'free_shipping' ? '' : String(p.value),
  maxDiscount: text(p.maxDiscount),
  minPurchase: p.minPurchase ? String(p.minPurchase) : '',
  startDate: promoDateInput(p.startsAt),
  endDate: promoDateInput(p.expiresAt),
  usageLimit: text(p.usageLimit),
  perCustomerLimit: text(p.perCustomerLimit),
  newCustomersOnly: p.newCustomersOnly,
  enabled: p.enabled,
  everything: !p.categories.length && !p.products.length && !p.sellers.length,
  categories: p.categories.map((c) => c.id),
  products: p.products,
  sellers: p.sellers,
});

const orNull = (s: string) => (s.trim() === '' ? null : Number(s));
const toInput = (f: FormState): PromoCodeInput => ({
  code: f.code.trim(),
  description: f.description.trim(),
  type: f.type,
  value: f.type === 'free_shipping' ? 0 : Number(f.value),
  maxDiscount: f.type === 'percentage' ? orNull(f.maxDiscount) : null,
  minPurchase: orNull(f.minPurchase) ?? 0,
  startDate: f.startDate || null,
  endDate: f.endDate || null,
  usageLimit: orNull(f.usageLimit),
  perCustomerLimit: orNull(f.perCustomerLimit),
  newCustomersOnly: f.newCustomersOnly,
  enabled: f.enabled,
  categories: f.everything ? [] : f.categories,
  products: f.everything ? [] : f.products.map((p) => p.id),
  sellers: f.everything ? [] : f.sellers.map((s) => s.id),
});

// In page order, to go to the first problem.
const FIELD_ORDER = ['code', 'description', 'type', 'value', 'maxDiscount', 'minPurchase', 'startDate', 'endDate', 'usageLimit', 'perCustomerLimit', 'categories', 'products', 'sellers'];

// Quick feedback; the server checks everything again (validators/promoCodeValidator.ts).
const validate = (f: FormState) => {
  const e: FieldErrors = {};
  const whole = (field: 'maxDiscount' | 'minPurchase' | 'usageLimit' | 'perCustomerLimit', min: number) => {
    if (f[field].trim() !== '' && !(Number.isInteger(Number(f[field])) && Number(f[field]) >= min)) e[field] = `Enter a whole number, ${min} or more`;
  };
  if (!/^[A-Z0-9-]{4,30}$/.test(f.code)) e.code = 'The code must be 4–30 letters, digits or dashes';
  const value = Number(f.value);
  if (f.type !== 'free_shipping' && (f.value.trim() === '' || !Number.isInteger(value) || value < 1)) e.value = 'Enter a whole number, 1 or more';
  else if (f.type === 'percentage' && value > 100) e.value = 'The discount must be from 1% to 100%';
  if (f.type === 'percentage') whole('maxDiscount', 1);
  whole('minPurchase', 0);
  whole('usageLimit', 1);
  whole('perCustomerLimit', 1);
  if (f.startDate && f.endDate && f.endDate < f.startDate) e.endDate = 'The end date can’t be before the start date';
  if (!f.everything && !f.categories.length && !f.products.length && !f.sellers.length) e.categories = 'Choose at least one category, product or shop';
  return e;
};

/** Without letters and digits that look alike. */
const randomCode = () => {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return `SHOP-${Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => letters[b % letters.length]).join('')}`;
};

// /admin/coupons/new and /admin/coupons/:id/edit
export default function AdminPromoCodeFormPage() {
  const { id } = useParams();
  const editing = Boolean(id);
  const navigate = useNavigate();
  const { notify } = useShop();
  const formRef = useRef<HTMLFormElement>(null);

  const [form, setForm] = useState<FormState>(EMPTY);
  const [usedCount, setUsedCount] = useState(0);
  const [categories, setCategories] = useState<AdminCategory[]>([]);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    document.title = `${editing ? 'Edit promo code' : 'Add promo code'} | ShopSphere admin`;
    let cancelled = false;
    setLoading(true);
    setLoadError('');
    Promise.all([categoryApi.adminList(), id ? promoCodeApi.get(id) : null])
      .then(([list, saved]) => {
        if (cancelled) return;
        setCategories(list.categories);
        setForm(saved ? toForm(saved.promoCode) : EMPTY);
        setUsedCount(saved?.promoCode.usedCount ?? 0);
      })
      .catch((err) => !cancelled && setLoadError(readApiError(err).message))
      .finally(() => !cancelled && setLoading(false));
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

  const set = (change: Partial<FormState>) => {
    setForm((f) => ({ ...f, ...change }));
    setErrors((e) => ({ ...e, ...Object.fromEntries(Object.keys(change).map((k) => [k, ''])), ...('everything' in change || 'products' in change || 'sellers' in change ? { categories: '' } : {}) }));
    setFormError('');
    setDirty(true);
  };

  const showProblems = (found: FieldErrors, message: string) => {
    setErrors(found);
    setFormError(message);
    const first = FIELD_ORDER.find((f) => found[f]);
    const at = first && formRef.current?.querySelector<HTMLElement>(`[data-field="${first}"]`);
    if (!at) return;
    at.scrollIntoView({ behavior: 'smooth', block: 'center' });
    at.querySelector<HTMLElement>('input, select, textarea')?.focus({ preventScroll: true });
  };

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return; // no double submissions
    const found = validate(form);
    if (Object.keys(found).length) return showProblems(found, 'Please fix the highlighted fields.');
    setSaving(true);
    setErrors({});
    setFormError('');
    try {
      const res = id ? await promoCodeApi.update(id, toInput(form)) : await promoCodeApi.create(toInput(form));
      setDirty(false);
      notify(`${res.promoCode.code} is ${res.promoCode.state === 'active' ? 'ready to use' : 'saved'}.`, { title: editing ? 'Promo code saved' : 'Promo code created' });
      navigate(`/admin/coupons/${res.promoCode.id}`, { replace: editing });
    } catch (err) {
      const { message, fields } = readApiError(err);
      setSaving(false);
      showProblems(fields, message);
    }
  };

  const title = editing ? 'Edit promo code' : 'Add a promo code';
  const backTo = id ? `/admin/coupons/${id}` : '/admin/coupons';
  if (loadError) {
    return (
      <AccountPanel title={title}>
        <EmptyState
          icon={<AlertCircle size={26} />}
          title="Couldn’t open this page"
          action={
            <Link to="/admin/coupons" className="btn btn--ghost">
              Back to promo codes
            </Link>
          }
        >
          {loadError}
        </EmptyState>
      </AccountPanel>
    );
  }

  /** A labelled number field. */
  const number = (name: 'value' | 'maxDiscount' | 'minPurchase' | 'usageLimit' | 'perCustomerLimit', label: string, hint: string, optional = true) => (
    <div data-field={name}>
      <Field label={label} optional={optional} error={errors[name]} hint={hint}>
        <input
          type="number"
          inputMode="numeric"
          min={0}
          step={1}
          value={form[name]}
          onChange={(e) => set({ [name]: e.target.value })}
          placeholder={optional && name !== 'minPurchase' ? 'No limit' : undefined}
          aria-invalid={Boolean(errors[name])}
          disabled={saving}
        />
      </Field>
    </div>
  );
  const chosenPaths = categories.filter((c) => form.categories.includes(c.id)).map((c) => `${c.path}/`);

  return (
    <AccountPanel
      title={title}
      description="Changes count for new orders. Orders that were already placed keep their discount."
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
      ) : (
        <form ref={formRef} className="product-form promo-form" onSubmit={onSubmit} noValidate aria-busy={saving}>
          {formError && (
            <div className="form-alert form-alert--tight" role="alert">
              <AlertCircle size={16} aria-hidden="true" /> <span>{formError}</span>
            </div>
          )}

          <section className="product-form__section">
            <h3>Code</h3>
            <div data-field="code">
              <Field label="Promo code" error={errors.code} hint={usedCount ? 'Already used, so its name can’t be changed.' : 'Letters, digits and dashes. Customers can type it in small letters too.'}>
                <input
                  value={form.code}
                  onChange={(e) => set({ code: e.target.value.toUpperCase().replace(/\s/g, '') })}
                  placeholder="e.g. WELCOME20"
                  maxLength={30}
                  spellCheck={false}
                  autoComplete="off"
                  autoCapitalize="characters"
                  aria-invalid={Boolean(errors.code)}
                  disabled={saving || usedCount > 0}
                />
              </Field>
              {!usedCount && (
                <button type="button" className="acc-link promo-form__random" onClick={() => set({ code: randomCode() })} disabled={saving}>
                  <WandSparkles size={15} aria-hidden="true" /> Make one for me
                </button>
              )}
            </div>
            <div data-field="description">
              <Field label="Description" optional error={errors.description} hint="Only admins see this.">
                <input value={form.description} onChange={(e) => set({ description: e.target.value })} placeholder="e.g. Eid campaign on Facebook" maxLength={200} disabled={saving} />
              </Field>
            </div>
          </section>

          <section className="product-form__section">
            <h3>Discount</h3>
            <fieldset className="promo-types" data-field="type" disabled={saving}>
              <legend className="pf-field__label">Discount type</legend>
              {(Object.keys(PROMO_TYPE_LABELS) as PromoCodeType[]).map((type) => (
                <label key={type} className="pf-toggle">
                  <input type="radio" name="type" checked={form.type === type} onChange={() => set({ type })} />
                  <span>
                    <b>{PROMO_TYPE_LABELS[type]}</b>
                    <small>{{ percentage: 'e.g. 20% off', fixed: 'e.g. ৳200 off', free_shipping: 'No delivery fee' }[type]}</small>
                  </span>
                </label>
              ))}
            </fieldset>
            <div className="account-form__grid">
              {form.type !== 'free_shipping' && number('value', form.type === 'percentage' ? 'Discount (%)' : 'Discount (৳)', 'Taken off the price of the products', false)}
              {form.type === 'percentage' && number('maxDiscount', 'Maximum discount (৳)', 'The most one order can save')}
              {number('minPurchase', 'Minimum purchase (৳)', 'All products in the order together, before delivery')}
            </div>
          </section>

          <section className="product-form__section">
            <h3>When and how often</h3>
            <div className="account-form__grid">
              <div data-field="startDate">
                <Field label="Start date" optional error={errors.startDate} hint="Empty: right away">
                  <input type="date" value={form.startDate} onChange={(e) => set({ startDate: e.target.value })} disabled={saving} />
                </Field>
              </div>
              <div data-field="endDate">
                <Field label="End date" optional error={errors.endDate} hint="The last day it works. Empty: no end">
                  <input type="date" value={form.endDate} min={form.startDate || undefined} onChange={(e) => set({ endDate: e.target.value })} aria-invalid={Boolean(errors.endDate)} disabled={saving} />
                </Field>
              </div>
              {number('usageLimit', 'Total usage limit', usedCount ? `Used ${usedCount} ${usedCount === 1 ? 'time' : 'times'} so far` : 'Orders of all customers together')}
              {number('perCustomerLimit', 'Limit per customer', 'Orders of one customer')}
            </div>
            <label className="pf-toggle">
              <input type="checkbox" checked={form.newCustomersOnly} onChange={(e) => set({ newCustomersOnly: e.target.checked })} disabled={saving} />
              <span>
                <b>First order only</b>
                <small>For customers who haven’t ordered before. Cancelled orders don’t count.</small>
              </span>
            </label>
          </section>

          <section className="product-form__section">
            <h3>Products</h3>
            <fieldset className="promo-types promo-types--two" disabled={saving}>
              <legend className="pf-field__label">What the discount is for</legend>
              <label className="pf-toggle">
                <input type="radio" name="scope" checked={form.everything} onChange={() => set({ everything: true })} />
                <span>
                  <b>All products</b>
                  <small>Everything in the shop</small>
                </span>
              </label>
              <label className="pf-toggle">
                <input type="radio" name="scope" checked={!form.everything} onChange={() => set({ everything: false })} />
                <span>
                  <b>Chosen products</b>
                  <small>Some categories, products or shops</small>
                </span>
              </label>
            </fieldset>

            {!form.everything && (
              <div className="promo-scope">
                <p className="promo-scope__how">The discount is for everything you choose here, together: a product only has to match one of the three.</p>
                <fieldset data-field="categories" disabled={saving}>
                  <legend className="pf-field__label">Categories</legend>
                  <div className={`promo-categories ${errors.categories ? 'is-invalid' : ''}`}>
                    {categories.length === 0 && <p className="promo-picker__note">There are no categories yet.</p>}
                    {categories.map((c) => {
                      // Chosen together with a category above it.
                      const included = chosenPaths.some((path) => c.path.startsWith(path));
                      return (
                        <label key={c.id} style={{ paddingInlineStart: (c.level - 1) * 22 }}>
                          <input
                            type="checkbox"
                            checked={included || form.categories.includes(c.id)}
                            disabled={included}
                            onChange={(e) => set({ categories: e.target.checked ? [...form.categories, c.id] : form.categories.filter((x) => x !== c.id) })}
                          />
                          <span>{c.name}</span>
                          <small>{c.totalProductCount}</small>
                        </label>
                      );
                    })}
                  </div>
                  {errors.categories ? (
                    <p className="field__error" role="alert">
                      {errors.categories}
                    </p>
                  ) : (
                    <p className="pf-field__hint">Sub-categories come with their category.</p>
                  )}
                </fieldset>
                <fieldset data-field="products" disabled={saving}>
                  <legend className="pf-field__label">Products</legend>
                  <PromoProductPicker value={form.products} onChange={(products) => set({ products })} disabled={saving} />
                  {errors.products && (
                    <p className="field__error" role="alert">
                      {errors.products}
                    </p>
                  )}
                </fieldset>
                <fieldset data-field="sellers" disabled={saving}>
                  <legend className="pf-field__label">Shops</legend>
                  <PromoSellerPicker value={form.sellers} onChange={(sellers) => set({ sellers })} disabled={saving} />
                  {errors.sellers ? (
                    <p className="field__error" role="alert">
                      {errors.sellers}
                    </p>
                  ) : (
                    <p className="pf-field__hint">Everything these sellers sell, also what they add later.</p>
                  )}
                </fieldset>
              </div>
            )}
          </section>

          <label className="pf-toggle">
            <input type="checkbox" checked={form.enabled} onChange={(e) => set({ enabled: e.target.checked })} disabled={saving} />
            <span>
              <b>Switched on</b>
              <small>When off, nobody can use the code.</small>
            </span>
          </label>

          <div className="account-form__actions">
            <Link to={backTo} className="btn btn--ghost">
              Cancel
            </Link>
            <button type="submit" className="btn btn--primary" disabled={saving}>
              {saving ? <Loader2 size={16} className="spin" aria-hidden="true" /> : <Save size={16} aria-hidden="true" />}
              {saving ? 'Saving…' : editing ? 'Save changes' : 'Create promo code'}
            </button>
          </div>
        </form>
      )}
    </AccountPanel>
  );
}
