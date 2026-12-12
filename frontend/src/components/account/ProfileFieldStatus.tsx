import { Cake, Check, ChevronRight, ImagePlus, Mail, MapPin, Phone, UserRound, type LucideIcon } from 'lucide-react';
import type { ProfileFieldKey, ProfileFieldState } from '../../types/account.ts';

interface FieldText {
  icon: LucideIcon;
  label: string;
  /** What completes it: the title of its dialog. */
  action: string;
  why: string;
}

export const PROFILE_FIELD_TEXT: Record<ProfileFieldKey, FieldText> = {
  fullName: { icon: UserRound, label: 'Full name', action: 'Add your full name', why: 'Shown on your orders and deliveries.' },
  email: { icon: Mail, label: 'Email address', action: 'Verify your email', why: 'Confirm that this address is yours.' },
  profilePicture: { icon: ImagePlus, label: 'Profile picture', action: 'Add a profile picture', why: 'Make the account feel like yours.' },
  phoneNumber: { icon: Phone, label: 'Phone number', action: 'Add your phone number', why: 'So the courier can reach you.' },
  dateOfBirth: { icon: Cake, label: 'Date of birth', action: 'Add your date of birth', why: 'Only you can see it.' },
  shippingAddress: { icon: MapPin, label: 'Shipping address', action: 'Add a shipping address', why: 'Pick it in one tap at checkout.' },
};

interface ProfileFieldStatusProps {
  field: ProfileFieldState;
  onOpen: (key: ProfileFieldKey) => void;
}

// One line of the checklist: done (a tick) or missing (a button that opens the form for it).
export default function ProfileFieldStatus({ field, onOpen }: ProfileFieldStatusProps) {
  const { icon: Icon, label, action, why } = PROFILE_FIELD_TEXT[field.key];

  if (field.complete) {
    return (
      <li className="setup-item is-done">
        <span className="setup-item__icon" aria-hidden="true">
          <Check size={17} strokeWidth={3} />
        </span>
        <span className="setup-item__text">
          <strong>{label}</strong>
          <small>Completed</small>
        </span>
      </li>
    );
  }

  return (
    <li className="setup-item">
      <button type="button" onClick={() => onOpen(field.key)} aria-label={`${label}, not completed. ${action}`}>
        <span className="setup-item__icon" aria-hidden="true">
          <Icon size={17} />
        </span>
        <span className="setup-item__text">
          <strong>{label}</strong>
          <small>{why}</small>
        </span>
        <span className="setup-item__gain">+{field.weight}%</span>
        <ChevronRight size={17} className="setup-item__chev" aria-hidden="true" />
      </button>
    </li>
  );
}
