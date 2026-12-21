import { BellRing, ImagePlus, Mail, MapPin, Phone, UserRound, type LucideIcon } from 'lucide-react';
import type { ProfileFieldKey, ProfileFieldState } from '../../types/account.ts';
import SetupItem from '../onboarding/SetupItem.tsx';

interface FieldText {
  icon: LucideIcon;
  label: string;
  /** What completes it: the title of its dialog. */
  action: string;
  why: string;
  /** Done on its own page instead of in a dialog. */
  page?: string;
}

export const PROFILE_FIELD_TEXT: Record<ProfileFieldKey, FieldText> = {
  fullName: { icon: UserRound, label: 'Full name', action: 'Add your full name', why: 'Shown on your orders and deliveries.' },
  email: { icon: Mail, label: 'Email verification', action: 'Verify your email', why: 'Confirm that this address is yours.' },
  phoneNumber: { icon: Phone, label: 'Phone number', action: 'Add your phone number', why: 'So the courier can reach you.' },
  shippingAddress: { icon: MapPin, label: 'Delivery address', action: 'Add a delivery address', why: 'Pick it in one tap at checkout.' },
  profilePicture: { icon: ImagePlus, label: 'Profile photo', action: 'Add a profile photo', why: 'Make the account feel like yours.' },
  notificationPreferences: {
    icon: BellRing,
    label: 'Notification preferences',
    action: 'Choose your notifications',
    why: 'Choose what we tell you about, and how.',
    page: '/settings/notifications',
  },
};

interface ProfileFieldStatusProps {
  field: ProfileFieldState;
  onOpen: (key: ProfileFieldKey) => void;
}

// One line of the profile checklist. Missing: a button that opens the form for it. Done: a way to change it.
export default function ProfileFieldStatus({ field, onOpen }: ProfileFieldStatusProps) {
  const { icon, label, why } = PROFILE_FIELD_TEXT[field.key];
  // A verified address is changed on the profile page, where it is verified again.
  const page = PROFILE_FIELD_TEXT[field.key].page ?? (field.key === 'email' && field.complete ? '/account/profile' : undefined);
  const verb = field.complete ? (field.key === 'notificationPreferences' ? 'Review' : 'Edit') : field.key === 'email' ? 'Verify' : 'Add';
  return (
    <SetupItem
      icon={icon}
      label={label}
      note={why}
      complete={field.complete}
      required={field.required}
      gain={field.gain}
      action={page ? { label: field.complete ? verb : 'Choose', to: page } : { label: verb, onClick: () => onOpen(field.key) }}
    />
  );
}
