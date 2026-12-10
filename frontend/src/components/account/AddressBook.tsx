import { AlertCircle, Building2, Home, Loader2, MapPin, Pencil, Plus, Star, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { accountApi } from '../../api/accountApi.ts';
import { useAuth } from '../../context/AuthContext.jsx';
import { useShop } from '../../context/ShopContext.tsx';
import type { Address, AddressInput } from '../../types/account.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import ConfirmDialog from '../common/ConfirmDialog.tsx';
import AccountPanel, { EmptyState } from './AccountPanel.tsx';
import AddressForm, { ADDRESS_TYPES, emptyAddress } from './AddressForm.tsx';

const MAX_ADDRESSES = 10;

const TYPE_ICONS = { home: Home, office: Building2, other: MapPin } as const;

const toInput = ({ fullName, phone, street, city, state, postalCode, country, type, isDefault }: Address): AddressInput => ({
  fullName,
  phone,
  street,
  city,
  state,
  postalCode,
  country,
  type,
  isDefault,
});

type Editor = { mode: 'add' } | { mode: 'edit'; address: Address } | null;

// Saved delivery addresses: list, add, edit, delete and pick the default.
// All data comes from /api/users/addresses; every change returns the updated list.
export default function AddressBook() {
  const { user } = useAuth();
  const { notify } = useShop();
  const [addresses, setAddresses] = useState<Address[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [editor, setEditor] = useState<Editor>(null);
  const [toDelete, setToDelete] = useState<Address | null>(null);
  const [busyId, setBusyId] = useState('');
  const [actionError, setActionError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError('');
    accountApi
      .getAddresses()
      .then((res) => !cancelled && setAddresses(res.addresses))
      .catch((err) => !cancelled && setLoadError(readApiError(err).message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const save = async (data: AddressInput) => {
    try {
      const res =
        editor?.mode === 'edit'
          ? await accountApi.updateAddress(editor.address.id, data)
          : await accountApi.addAddress(data);
      setAddresses(res.addresses);
      notify(editor?.mode === 'edit' ? 'Your changes to this address are saved.' : 'You can choose it at checkout.', {
        title: editor?.mode === 'edit' ? 'Address updated' : 'Address added',
      });
      setEditor(null);
      return null;
    } catch (err) {
      return readApiError(err);
    }
  };

  const makeDefault = async (a: Address) => {
    setBusyId(a.id);
    setActionError('');
    try {
      const res = await accountApi.setDefaultAddress(a.id);
      setAddresses(res.addresses);
      notify(`${a.street}, ${a.city} is now your default address.`, { title: 'Default address updated' });
    } catch (err) {
      setActionError(readApiError(err).message);
    } finally {
      setBusyId('');
    }
  };

  const confirmDelete = async () => {
    if (!toDelete) return;
    setBusyId(toDelete.id);
    setActionError('');
    try {
      const res = await accountApi.deleteAddress(toDelete.id);
      setAddresses(res.addresses);
      notify('The address has been removed from your account.', { title: 'Address deleted', variant: 'info' });
      if (editor?.mode === 'edit' && editor.address.id === toDelete.id) setEditor(null);
    } catch (err) {
      setActionError(readApiError(err).message);
    } finally {
      setBusyId('');
      setToDelete(null);
    }
  };

  const full = addresses.length >= MAX_ADDRESSES;
  const typeLabel = (t: Address['type']) => ADDRESS_TYPES.find((x) => x.value === t)?.label ?? 'Other';

  return (
    <AccountPanel
      title="Saved addresses"
      description={`Delivery addresses you can pick at checkout. You can save up to ${MAX_ADDRESSES}.`}
    >
      {actionError && (
        <p className="form-alert form-alert--tight" role="alert">
          <AlertCircle size={18} /> {actionError}
        </p>
      )}

      {editor && (
        <AddressForm
          key={editor.mode === 'edit' ? editor.address.id : 'new'}
          initial={
            editor.mode === 'edit'
              ? toInput(editor.address)
              : // Prefill name and phone from the profile; the first address becomes the default anyway.
                { ...emptyAddress(user?.name ?? '', user?.phone ?? ''), isDefault: addresses.length === 0 }
          }
          isEdit={editor.mode === 'edit'}
          lockedDefault={editor.mode === 'edit' ? editor.address.isDefault : addresses.length === 0}
          onSave={save}
          onCancel={() => setEditor(null)}
        />
      )}

      {loading ? (
        <ul className="address-list" aria-busy="true" aria-label="Loading addresses">
          {[0, 1].map((i) => (
            <li key={i} className="address-card address-card--skeleton">
              <span className="skeleton" />
            </li>
          ))}
        </ul>
      ) : loadError ? (
        <EmptyState
          icon={<AlertCircle size={26} />}
          title="Couldn’t load your addresses"
          action={
            <button type="button" className="btn btn--ghost" onClick={() => setReloadKey((k) => k + 1)}>
              Try again
            </button>
          }
        >
          {loadError}
        </EmptyState>
      ) : addresses.length === 0 ? (
        !editor && (
          <EmptyState
            icon={<MapPin size={26} />}
            title="No saved addresses yet"
            action={
              <button type="button" className="btn btn--primary" onClick={() => setEditor({ mode: 'add' })}>
                <Plus size={16} /> Add your first address
              </button>
            }
          >
            Save your home or office address once and pick it in one tap at checkout.
          </EmptyState>
        )
      ) : (
        <ul className="address-list">
          {addresses.map((a) => {
            const Icon = TYPE_ICONS[a.type] ?? MapPin;
            const busy = busyId === a.id;
            return (
              <li key={a.id} className={`address-card ${a.isDefault ? 'is-default' : ''}`}>
                <div className="address-card__top">
                  <span className="address-card__type">
                    <Icon size={14} /> {typeLabel(a.type)}
                  </span>
                  {a.isDefault && (
                    <span className="address-card__default">
                      <Star size={12} fill="currentColor" /> Default
                    </span>
                  )}
                </div>
                <strong>{a.fullName}</strong>
                <address>
                  {a.street}
                  <br />
                  {a.city}, {a.state} {a.postalCode}
                  <br />
                  {a.country}
                </address>
                <small>{a.phone}</small>

                <div className="address-card__actions">
                  {!a.isDefault && (
                    <button type="button" className="address-card__link" onClick={() => makeDefault(a)} disabled={Boolean(busyId)}>
                      {busy ? <Loader2 size={14} className="spin" /> : <Star size={14} />} Set as default
                    </button>
                  )}
                  <span className="address-card__icons">
                    <button
                      type="button"
                      onClick={() => setEditor({ mode: 'edit', address: a })}
                      aria-label={`Edit address: ${a.street}`}
                      title="Edit"
                      disabled={Boolean(busyId)}
                    >
                      <Pencil size={16} />
                    </button>
                    <button
                      type="button"
                      className="is-danger"
                      onClick={() => setToDelete(a)}
                      aria-label={`Delete address: ${a.street}`}
                      title="Delete"
                      disabled={Boolean(busyId)}
                    >
                      <Trash2 size={16} />
                    </button>
                  </span>
                </div>
              </li>
            );
          })}
          {!editor && !full && (
            <li className="address-card address-card--add">
              <button type="button" onClick={() => setEditor({ mode: 'add' })}>
                <span aria-hidden="true">
                  <Plus size={22} />
                </span>
                Add new address
              </button>
            </li>
          )}
        </ul>
      )}

      <ConfirmDialog
        open={Boolean(toDelete)}
        title="Delete this address?"
        message={
          toDelete
            ? `${toDelete.street}, ${toDelete.city} will be removed from your account.${
                toDelete.isDefault && addresses.length > 1 ? ' Your most recent other address will become the default.' : ''
              }`
            : ''
        }
        confirmLabel="Delete address"
        busy={Boolean(toDelete && busyId === toDelete.id)}
        onConfirm={confirmDelete}
        onCancel={() => setToDelete(null)}
      />
    </AccountPanel>
  );
}
