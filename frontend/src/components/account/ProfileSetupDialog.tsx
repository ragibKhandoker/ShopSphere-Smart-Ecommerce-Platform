import { X } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { accountApi } from '../../api/accountApi.ts';
import { useAuth } from '../../context/AuthContext.jsx';
import { useShop } from '../../context/ShopContext.tsx';
import type { Address, AddressInput, ProfileFieldKey, ProfileInput } from '../../types/account.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import AddressForm, { addressInput, emptyAddress } from './AddressForm.tsx';
import EmailVerifyForm from './EmailVerifyForm.tsx';
import ProfileEditForm from './ProfileEditForm.tsx';
import { PROFILE_FIELD_TEXT } from './ProfileFieldStatus.tsx';
import ProfilePhotoPicker from './ProfilePhotoPicker.tsx';

// The parts that are one box of the profile form.
const FORM_FIELDS: Partial<Record<ProfileFieldKey, keyof ProfileInput>> = {
  fullName: 'name',
  phoneNumber: 'phone',
  dateOfBirth: 'dateOfBirth',
};

interface ProfileSetupDialogProps {
  field: ProfileFieldKey;
  /** The saved default address, if any: it is corrected instead of adding another one. */
  defaultAddress?: Address;
  onAddressesChange?: (addresses: Address[]) => void;
  onClose: () => void;
}

// Completes one part of the profile without leaving the page. Every part uses the same form as its
// own section of the account (details, photo, addresses). Open for as long as it is mounted.
export default function ProfileSetupDialog({ field, defaultAddress, onAddressesChange, onClose }: ProfileSetupDialogProps) {
  const { user } = useAuth();
  const { notify } = useShop();
  const ref = useRef<HTMLDialogElement>(null);
  const [changingEmail, setChangingEmail] = useState(false);

  // A layout effect, so it closes before it leaves the page and focus goes back to the button that opened it.
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  if (!user) return null;

  const saveAddress = async (data: AddressInput) => {
    try {
      const res = defaultAddress
        ? await accountApi.updateAddress(defaultAddress.id, data)
        : await accountApi.addAddress({ ...data, isDefault: true });
      onAddressesChange?.(res.addresses);
      notify('You can choose it at checkout.', { title: 'Address saved' });
      onClose();
      return null;
    } catch (err) {
      return readApiError(err);
    }
  };

  const formField = FORM_FIELDS[field];
  let body: ReactNode;
  if (formField) {
    body = <ProfileEditForm only={formField} onSaved={onClose} onCancel={onClose} />;
  } else if (field === 'profilePicture') {
    body = <ProfilePhotoPicker onSaved={onClose} />;
  } else if (field === 'shippingAddress') {
    body = (
      <AddressForm
        initial={defaultAddress ? addressInput(defaultAddress) : { ...emptyAddress(user.name, user.phone), isDefault: true }}
        isEdit={Boolean(defaultAddress)}
        lockedDefault
        onSave={saveAddress}
        onCancel={onClose}
      />
    );
  } else if (changingEmail) {
    const back = () => setChangingEmail(false);
    body = <ProfileEditForm only="email" onSaved={back} onCancel={back} />;
  } else {
    body = <EmailVerifyForm onVerified={onClose} onChangeEmail={() => setChangingEmail(true)} />;
  }

  const { action, why } = PROFILE_FIELD_TEXT[field];
  return (
    <dialog
      ref={ref}
      className={`confirm-dialog setup-dialog ${field === 'shippingAddress' ? 'setup-dialog--wide' : ''}`}
      aria-labelledby="setup-dialog-title"
      onCancel={(e) => {
        // Closing the file chooser also fires "cancel", but from the file input inside.
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        onClose();
      }}
    >
      <header className="setup-dialog__head">
        <div>
          <h2 id="setup-dialog-title">{changingEmail ? 'Change your email' : action}</h2>
          <p>{why}</p>
        </div>
        <button type="button" className="setup-dialog__close" onClick={onClose} aria-label="Close">
          <X size={20} />
        </button>
      </header>
      <div className="setup-dialog__body">{body}</div>
    </dialog>
  );
}
