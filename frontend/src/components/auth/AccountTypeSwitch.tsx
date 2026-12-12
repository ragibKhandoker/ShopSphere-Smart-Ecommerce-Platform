import { Check, ShieldCheck, ShoppingBag, Store, type LucideIcon } from 'lucide-react';
import type { KeyboardEvent } from 'react';
import type { AccountType, SignInType } from '../../types/account.ts';

interface Option<T extends SignInType> {
  value: T;
  title: string;
  text: string;
  icon: LucideIcon;
}

const OPTIONS: Option<AccountType>[] = [
  { value: 'buyer', title: 'Buyer', text: 'Shop, track orders, save favourites', icon: ShoppingBag },
  { value: 'seller', title: 'Seller', text: 'Open a shop and sell your products', icon: Store },
];

// The login page adds Admin. It isn't on the register page: nobody can sign up as an admin.
const SIGN_IN_OPTIONS: Option<SignInType>[] = [
  { value: 'buyer', title: 'Buyer', text: 'Shop and track orders', icon: ShoppingBag },
  { value: 'seller', title: 'Seller', text: 'Run your shop', icon: Store },
  { value: 'admin', title: 'Admin', text: 'Manage the store', icon: ShieldCheck },
];

interface SwitchProps<T extends SignInType> {
  options: Option<T>[];
  value: T;
  onChange: (type: T) => void;
  disabled?: boolean;
  /** "Sign up as" on the register page, "Sign in as" on the login page. */
  label?: string;
}

// Big cards at the top of the login / register forms: buyer, seller (or admin, login only).
// A radio group: arrow keys switch between them.
function TypeSwitch<T extends SignInType>({ options, value, onChange, disabled, label = 'I want to' }: SwitchProps<T>) {
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    const step = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1;
    const index = options.findIndex((o) => o.value === value);
    const next = options[(index + step + options.length) % options.length].value;
    onChange(next);
    e.currentTarget.querySelector<HTMLButtonElement>(`[data-type="${next}"]`)?.focus();
  };

  return (
    <div className="type-switch">
      <span className="type-switch__label" id="account-type-label">
        {label}
      </span>
      <div className={`type-switch__options ${options.length > 2 ? 'type-switch__options--three' : ''}`} role="radiogroup" aria-labelledby="account-type-label" onKeyDown={onKeyDown}>
        {options.map(({ value: v, title, text, icon: Icon }) => {
          const active = v === value;
          return (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={active}
              tabIndex={active ? 0 : -1}
              data-type={v}
              className={`type-switch__option ${active ? 'is-active' : ''}`}
              onClick={() => !active && onChange(v)}
              disabled={disabled}
            >
              <span className="type-switch__icon" aria-hidden="true">
                <Icon size={20} />
              </span>
              <span className="type-switch__text">
                <strong>{title}</strong>
                <small>{text}</small>
              </span>
              <span className="type-switch__check" aria-hidden="true">
                {active && <Check size={13} strokeWidth={3} />}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

type Props<T extends SignInType> = Omit<SwitchProps<T>, 'options'>;

/** Register page: buyer or seller. */
export default function AccountTypeSwitch(props: Props<AccountType>) {
  return <TypeSwitch options={OPTIONS} {...props} />;
}

/** Login page: buyer, seller or admin. */
export function SignInTypeSwitch(props: Props<SignInType>) {
  return <TypeSwitch options={SIGN_IN_OPTIONS} {...props} />;
}
