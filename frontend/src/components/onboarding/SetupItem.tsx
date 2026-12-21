import { Check, ChevronRight, type LucideIcon } from 'lucide-react';
import { Link } from 'react-router-dom';

export interface SetupAction {
  label: string;
  /** A page, or something on this one. */
  to?: string;
  onClick?: () => void;
}

interface SetupItemProps {
  icon: LucideIcon;
  label: string;
  /** What it is for, or why it can't be done yet. */
  note: string;
  complete: boolean;
  required: boolean;
  /** Points it adds now. */
  gain: number;
  /** None: nothing to do here (waiting for the shop's review, say). */
  action?: SetupAction;
}

// One line of a setup checklist: the profile's (ProfileSetupCard) or the shop's (StoreSetupCard). Whether it is done
// comes from the server, from the account's own data.
export default function SetupItem({ icon: Icon, label, note, complete, required, gain, action }: SetupItemProps) {
  const name = `${label}${required ? '' : ', optional'}, ${complete ? 'completed' : 'not completed'}`;
  const button = action && (
    action.to ? (
      <Link to={action.to} className="setup-item__action" aria-label={`${action.label}: ${label}`}>
        {action.label} <ChevronRight size={15} aria-hidden="true" />
      </Link>
    ) : (
      <button type="button" className="setup-item__action" onClick={action.onClick} aria-label={`${action.label}: ${label}`}>
        {action.label} <ChevronRight size={15} aria-hidden="true" />
      </button>
    )
  );
  return (
    <li className={`setup-item ${complete ? 'is-done' : ''}`} aria-label={name}>
      <span className="setup-item__icon" aria-hidden="true">
        {complete ? <Check size={17} strokeWidth={3} /> : <Icon size={17} />}
      </span>
      <span className="setup-item__text">
        <strong>
          {label}
          {!required && <em className="setup-item__tag">Optional</em>}
        </strong>
        <small>{complete ? 'Completed' : note}</small>
      </span>
      {!complete && gain > 0 && <span className="setup-item__gain">+{gain}%</span>}
      {button}
    </li>
  );
}
