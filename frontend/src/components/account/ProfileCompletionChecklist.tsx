import type { ProfileFieldKey, ProfileFieldState } from '../../types/account.ts';
import ProfileFieldStatus from './ProfileFieldStatus.tsx';

interface ProfileCompletionChecklistProps {
  fields: ProfileFieldState[];
  onOpen: (key: ProfileFieldKey) => void;
}

export default function ProfileCompletionChecklist({ fields, onOpen }: ProfileCompletionChecklistProps) {
  return (
    <ul className="setup-list" aria-label="Profile checklist">
      {fields.map((f) => (
        <ProfileFieldStatus key={f.key} field={f} onOpen={onOpen} />
      ))}
    </ul>
  );
}
