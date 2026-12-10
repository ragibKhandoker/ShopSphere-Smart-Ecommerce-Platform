import type { ReactNode } from 'react';

interface AccountPanelProps {
  title: ReactNode;
  description?: ReactNode;
  /** Button or link shown on the right of the heading. */
  action?: ReactNode;
  id?: string;
  className?: string;
  children: ReactNode;
}

// White card with a heading row, used by every section of the account area.
export default function AccountPanel({ title, description, action, id, className = '', children }: AccountPanelProps) {
  return (
    <section id={id} className={`acc-panel ${className}`}>
      <header className="acc-panel__head">
        <div>
          <h2>{title}</h2>
          {description && <p>{description}</p>}
        </div>
        {action && <div className="acc-panel__action">{action}</div>}
      </header>
      <div className="acc-panel__body">{children}</div>
    </section>
  );
}

interface EmptyStateProps {
  icon: ReactNode;
  title: string;
  children: ReactNode;
  action?: ReactNode;
}

// Centred "nothing here yet" message with an icon and a next step.
export function EmptyState({ icon, title, children, action }: EmptyStateProps) {
  return (
    <div className="acc-empty">
      <span className="acc-empty__icon" aria-hidden="true">
        {icon}
      </span>
      <strong>{title}</strong>
      <p>{children}</p>
      {action}
    </div>
  );
}
