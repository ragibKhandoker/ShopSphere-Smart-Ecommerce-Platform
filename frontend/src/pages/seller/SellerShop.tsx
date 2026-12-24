import { ExternalLink, Link2, Loader2, Mail, MapPin, Phone, Save, Store } from 'lucide-react';
import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { sellerApi } from '../../api/sellerApi.ts';
import AccountPanel from '../../components/account/AccountPanel.tsx';
import FormField from '../../components/auth/FormField.jsx';
import ProductField from '../../components/common/ProductField.tsx';
import SellerStatusBanner, { SellerStatusPill } from '../../components/seller/SellerStatusBanner.tsx';
import ShopPhotoPicker from '../../components/seller/ShopPhotoPicker.tsx';
import ShopStats from '../../components/seller/ShopStats.tsx';
import StoreHeader from '../../components/store/StoreHeader.tsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useCategories } from '../../context/CategoryContext.tsx';
import { useShop } from '../../context/ShopContext.tsx';
import type { BusinessType, FieldErrors, SellerInfo } from '../../types/account.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { formatDate } from '../../utils/orderStatus.ts';
import { storeUrl, toSlug } from '../../utils/stores.ts';

const SHOP_NAME_RE = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} &'.-]*$/u;

// /seller/shop: how the shop looks to customers (/store/<address>): its statistics, photos and details.
// A new seller names the shop here first. Saving sends a new shop, or a rejected one, to the admin for review.
export default function SellerShop() {
  const { user, updateUser } = useAuth();
  const { notify } = useShop();
  const { tree } = useCategories();
  // null until the shop is set up.
  const seller = user?.seller ?? null;

  const [form, setForm] = useState({
    shopName: seller?.shopName ?? '',
    slug: seller?.slug ?? '',
    businessType: (seller?.businessType ?? 'individual') as BusinessType,
    category: seller?.category ?? '',
    location: seller?.location ?? '',
    contactEmail: seller?.contactEmail ?? '',
    contactPhone: seller?.contactPhone ?? '',
    description: seller?.description ?? '',
  });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [alert, setAlert] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    document.title = 'Shop settings | Seller Center';
  }, []);

  if (!user) return null;

  const set = (changes: Partial<typeof form>) => {
    setForm((f) => ({ ...f, ...changes }));
    setErrors((er) => ({ ...er, ...Object.fromEntries(Object.keys(changes).map((k) => [k, ''])) }));
  };
  const typed = (field: keyof typeof form) => ({
    name: field,
    value: form[field],
    error: errors[field],
    onChange: (e: ChangeEvent<HTMLInputElement>) => set({ [field]: e.target.value }),
  });
  const onSeller = (next: SellerInfo) => updateUser({ ...user, seller: next });

  // Until the shop exists or an address is typed, it follows the name.
  const address = form.slug || (seller ? '' : toSlug(form.shopName));
  const category = tree.find((c) => c.slug === form.category);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const name = form.shopName.trim().replace(/\s+/g, ' ');
    const slug = toSlug(address).replace(/-$/, '');
    const found: FieldErrors = {};
    if (name.length < 3 || name.length > 50) found.shopName = 'Shop name must be 3–50 characters';
    else if (!SHOP_NAME_RE.test(name)) found.shopName = 'Use letters, numbers, spaces, & . - or ’ only';
    if (slug.length < 3) found.slug = 'Store address must be 3–60 characters';
    if (form.description.length > 500) found.description = 'About your shop must be at most 500 characters';
    setErrors(found);
    if (Object.keys(found).length) return;

    setSaving(true);
    setAlert('');
    try {
      const res = await sellerApi.updateShop({
        ...form,
        shopName: name,
        slug,
        description: form.description.trim(),
        // One that isn't offered any more is dropped; without the list, it stays as it was.
        category: tree.length ? (category?.slug ?? '') : undefined,
      });
      onSeller(res.seller);
      setForm((f) => ({ ...f, ...res.seller }));
      notify(res.message, { title: res.seller.status === 'pending' && seller?.status !== 'pending' ? 'Sent for review' : 'Shop saved' });
    } catch (err) {
      const { message, fields } = readApiError(err);
      setErrors(fields);
      setAlert(message);
    } finally {
      setSaving(false);
    }
  };

  const approved = seller?.status === 'approved';

  return (
    <div className="seller-page">
      <SellerStatusBanner seller={seller} />
      {approved && <ShopStats />}

      {seller && (
        <AccountPanel
          title="Store preview"
          description={approved ? 'What customers see at the top of your store, with your changes below.' : 'Customers can open your store once it is approved.'}
          action={
            approved && (
              <Link to={storeUrl(seller.slug)} className="btn btn--ghost btn--sm">
                <ExternalLink size={15} aria-hidden="true" /> View store
              </Link>
            )
          }
        >
          <StoreHeader
            heading="h3"
            store={{
              shopName: form.shopName.trim() || 'Your shop',
              logo: seller.logo,
              banner: seller.banner,
              description: form.description.trim(),
              businessType: form.businessType,
              category: category ?? null,
              location: form.location.trim(),
              isVerified: approved,
              memberSince: user.createdAt,
            }}
          />
          <div className="shop-photos">
            <ShopPhotoPicker photo="logo" url={seller.logo} onSaved={onSeller} />
            <ShopPhotoPicker photo="banner" url={seller.banner} onSaved={onSeller} />
          </div>
        </AccountPanel>
      )}

      <AccountPanel
        title={seller ? 'Shop settings' : 'Set up your shop'}
        description="How your shop appears to shoppers on ShopSphere."
        action={seller && <SellerStatusPill status={seller.status} />}
      >
        <form className="account-form" onSubmit={onSubmit} noValidate>
          <div className="account-form__grid">
            <FormField label="Shop name" icon={Store} {...typed('shopName')} maxLength={50} hint="Shown as “Sold by …” on your products." />
            <FormField
              label="Store address"
              icon={Link2}
              {...typed('slug')}
              value={address}
              onChange={(e: ChangeEvent<HTMLInputElement>) => set({ slug: toSlug(e.target.value) })}
              maxLength={60}
              autoCapitalize="none"
              spellCheck={false}
              hint={
                seller && address !== seller.slug
                  ? `${window.location.host}/store/${address || '…'}. Links to your old address will keep working.`
                  : `${window.location.host}/store/${address || '…'}`
              }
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
                    <input type="radio" name="businessType" checked={form.businessType === value} onChange={() => set({ businessType: value })} />
                    <strong>{label}</strong>
                    <small>{hint}</small>
                  </label>
                ))}
              </div>
            </div>
            <ProductField label="Main category" optional error={errors.category} hint="What your shop mostly sells.">
              <select value={category?.slug ?? ''} onChange={(e) => set({ category: e.target.value })} disabled={!tree.length}>
                <option value="">Not chosen</option>
                {tree.map((c) => (
                  <option key={c.id} value={c.slug}>
                    {c.name}
                  </option>
                ))}
              </select>
            </ProductField>
            <FormField label={<Optional>Location</Optional>} icon={MapPin} {...typed('location')} maxLength={120} placeholder="Dhanmondi, Dhaka" hint="Shown to everyone: an area is enough." />
            <FormField
              label={<Optional>Contact email</Optional>}
              icon={Mail}
              type="email"
              {...typed('contactEmail')}
              maxLength={254}
              placeholder="support@yourshop.com"
              hint="Public. Your account’s own email is never shown."
            />
            <FormField
              label={<Optional>Contact phone</Optional>}
              icon={Phone}
              type="tel"
              {...typed('contactPhone')}
              maxLength={20}
              placeholder="017XXXXXXXX"
              hint="Public. Your account’s own number is never shown."
            />
            <label className="pf-field account-form__wide">
              <span className="pf-field__label">
                <Optional>About your shop</Optional>
              </span>
              <textarea
                rows={4}
                maxLength={500}
                value={form.description}
                onChange={(e) => set({ description: e.target.value })}
                placeholder="What do you sell? What makes your shop worth buying from?"
              />
              {errors.description ? (
                <span className="field__error">{errors.description}</span>
              ) : (
                <span className="pf-field__hint">{form.description.length}/500</span>
              )}
            </label>
          </div>

          {seller && (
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
          )}

          {alert && (
            <p className="form-alert" role="alert">
              {alert}
            </p>
          )}

          <div className="account-form__actions">
            <button type="submit" className="btn btn--primary" disabled={saving}>
              {saving ? <Loader2 size={16} className="spin" /> : <Save size={16} aria-hidden="true" />}
              {!seller || seller.status === 'rejected' ? 'Save and send for review' : 'Save changes'}
            </button>
          </div>
        </form>
      </AccountPanel>
    </div>
  );
}

const Optional = ({ children }: { children: string }) => (
  <>
    {children} <span className="field__optional">(optional)</span>
  </>
);
