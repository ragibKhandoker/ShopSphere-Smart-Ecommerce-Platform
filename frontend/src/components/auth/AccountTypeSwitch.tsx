import { Check, ShoppingBag, Store } from 'lucide-react';
import type { KeyboardEvent } from 'react';
import type { AccountType } from '../../types/account.ts';

const OPTIONS: { value: AccountType; title: string; text: string; icon: typeof Store }[] = [
  { value: 'buyer', title: 'Buyer', text: 'Shop, track orders, save favourites', icon: ShoppingBag },
  { value: 'seller', title: 'Seller', text: 'Open a shop and sell your products', icon: Store },
];

interface AccountTypeSwitchProps {
  value: AccountType;
  onChange: (type: AccountType) => void;
  disabled?: boolean;
  /** "Sign up as" on the register page, "Sign in as" on the login page. */
  label?: string;
}

// Two big cards at the top of the login / register forms: buyer or seller.
// A radio group: arrow keys switch between them.
export default function AccountTypeSwitch({ value, onChange, disabled, label = 'I want to' }: AccountTypeSwitchProps) {
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    const next = value === 'buyer' ? 'seller' : 'buyer';
    onChange(next);
    e.currentTarget.querySelector<HTMLButtonElement>(`[data-type="${next}"]`)?.focus();
  };

  return (
    <div className="type-switch">
      <span className="type-switch__label" id="account-type-label">
        {label}
      </span>
      <div className="type-switch__options" role="radiogroup" aria-labelledby="account-type-label" onKeyDown={onKeyDown}>
        {OPTIONS.map(({ value: v, title, text, icon: Icon }) => {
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
