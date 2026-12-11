import { Loader2, Save, Store } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { sellerApi } from '../../api/sellerApi.ts';
import AccountPanel from '../../components/account/AccountPanel.tsx';
import FormField from '../../components/auth/FormField.jsx';
import SellerStatusBanner, { SellerStatusPill } from '../../components/seller/SellerStatusBanner.tsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useShop } from '../../context/ShopContext.tsx';
import type { BusinessType, FieldErrors } from '../../types/account.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { formatDate } from '../../utils/orderStatus.ts';

const SHOP_NAME_RE = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} &'.-]*$/u;

// /seller/shop: shop name, business type and a short "about". A rejected seller who saves
// here is sent back to the admin for review.
export default function SellerShop() {
  const { user, updateUser } = useAuth();
  const { notify } = useShop();
  const seller = user?.seller;

  const [form, setForm] = useState({
    shopName: seller?.shopName ?? '',
    businessType: (seller?.businessType ?? 'individual') as BusinessType,
    description: seller?.description ?? '',
  });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [alert, setAlert] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    document.title = 'Shop settings | Seller Center';
  }, []);

  if (!user || !seller) return null;

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const name = form.shopName.trim().replace(/\s+/g, ' ');
    const found: FieldErrors = {};
    if (name.length < 3 || name.length > 50) found.shopName = 'Shop name must be 3–50 characters';
    else if (!SHOP_NAME_RE.test(name)) found.shopName = 'Use letters, numbers, spaces, & . - or ’ only';
    if (form.description.length > 500) found.description = 'About your shop must be at most 500 characters';
    setErrors(found);
    if (Object.keys(found).length) return;

    setSaving(true);
    setAlert('');
    try {
      const res = await sellerApi.updateShop({ ...form, shopName: name, description: form.description.trim() });
      updateUser({ ...user, seller: res.seller });
      notify(res.message, { title: res.seller.status === 'pending' && seller.status === 'rejected' ? 'Sent for review' : 'Shop saved' });
    } catch (err) {
      const { message, fields } = readApiError(err);
      setErrors(fields);
      setAlert(message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="seller-page">
      <SellerStatusBanner seller={seller} />
      <AccountPanel
        title="Shop settings"
        description="How your shop appears to shoppers on ShopSphere."
        action={<SellerStatusPill status={seller.status} />}
      >
        <form className="account-form" onSubmit={onSubmit} noValidate>
          <div className="account-form__grid">
            <FormField
              label="Shop name"
              name="shopName"
              icon={Store}
              value={form.shopName}
              onChange={(e) => {
                setForm((f) => ({ ...f, shopName: e.target.value }));
                setErrors((er) => ({ ...er, shopName: '' }));
              }}
              error={errors.shopName}
              maxLength={50}
              hint="Shown as “Sold by …” on your products."
            />
            <div className="field">
              <div className="field__label-row">
                <span className="biz-type__label" id="shop-biz-label">
                  Business type
                </span>
              </div>
              <div className="biz-type" role="radiogroup" aria-labelledby="shop-biz-label">
                {(
                  [
                    ['individual', 'Individual', 'You sell on your own'],
                    ['company', 'Registered business', 'Company or trade licence'],
                  ] as const
                ).map(([value, label, hint]) => (
                  <label key={value} className={`biz-type__option ${form.businessType === value ? 'is-active' : ''}`}>
                    <input
                      type="radio"
                      name="businessType"
                      checked={form.businessType === value}
                      onChange={() => setForm((f) => ({ ...f, businessType: value }))}
                    />
                    <strong>{label}</strong>
                    <small>{hint}</small>
                  </label>
                ))}
              </div>
            </div>
            <label className="pf-field account-form__wide">
              <span className="pf-field__label">
                About your shop <span className="field__optional">(optional)</span>
              </span>
              <textarea
                rows={4}
                maxLength={500}
                value={form.description}
                onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                placeholder="What do you sell? What makes your shop worth buying from?"
              />
              {errors.description ? (
                <span className="field__error">{errors.description}</span>
              ) : (
                <span className="pf-field__hint">{form.description.length}/500</span>
              )}
            </label>
          </div>

          <dl className="info-list">
            <div>
              <dt>Applied</dt>
              <dd>{formatDate(seller.appliedAt)}</dd>
            </div>
            <div>
              <dt>Reviewed</dt>
              <dd className={seller.reviewedAt ? '' : 'is-missing'}>{seller.reviewedAt ? formatDate(seller.reviewedAt) : 'Not yet'}</dd>
            </div>
          </dl>

          {alert && (
            <p className="form-alert" role="alert">
              {alert}
            </p>
          )}

          <div className="account-form__actions">
            <button type="submit" className="btn btn--primary" disabled={saving}>
              {saving ? <Loader2 size={16} className="spin" /> : <Save size={16} aria-hidden="true" />}
              {seller.status === 'rejected' ? 'Save and send for review' : 'Save changes'}
            </button>
          </div>
        </form>
      </AccountPanel>
    </div>
  );
}
