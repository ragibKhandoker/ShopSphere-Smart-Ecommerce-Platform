import { AlertCircle, FileClock, FileQuestion } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.jsx';
import { LEGAL_LINKS } from '../../utils/legal.ts';

export function LegalSkeleton() {
  return (
    <div className="legal-skeleton" role="status" aria-label="Loading the page">
      <span />
      <span />
      <span />
      <span />
      <span />
    </div>
  );
}

/** A page nobody has published yet, or an address that doesn't exist. */
export function LegalUnpublished({ title }: { title?: string }) {
  const { user } = useAuth();
  return (
    <div className="legal-state">
      {title ? <FileClock size={34} aria-hidden="true" /> : <FileQuestion size={34} aria-hidden="true" />}
      <h1>{title ?? 'This page doesn’t exist'}</h1>
      <p>{title ? 'This page is being prepared and will be available soon. If you have a question meanwhile, write to us.' : 'It may have been moved or taken down.'}</p>
      <div className="legal-state__actions">
        <Link to="/contact" className="btn btn--primary btn--sm">
          Contact us
        </Link>
        {user?.role === 'admin' ? (
          <Link to="/admin/legal-pages" className="btn btn--ghost btn--sm">
            Review and publish it
          </Link>
        ) : (
          <Link to="/help" className="btn btn--ghost btn--sm">
            Help Center
          </Link>
        )}
      </div>
    </div>
  );
}

export function LegalError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="legal-state" role="alert">
      <AlertCircle size={34} aria-hidden="true" />
      <h1>The page couldn’t be loaded</h1>
      <p>{message}</p>
      <div className="legal-state__actions">
        <button type="button" className="btn btn--primary btn--sm" onClick={onRetry}>
          Try again
        </button>
      </div>
    </div>
  );
}

/** Links to the other pages. */
export function RelatedPolicies({ current }: { current: string }) {
  return (
    <nav className="legal-related" aria-label="Related pages">
      <h2>Related pages</h2>
      <ul>
        {LEGAL_LINKS.filter((l) => l.slug !== current).map((l) => (
          <li key={l.slug}>
            <Link to={l.path}>{l.label}</Link>
          </li>
        ))}
        <li>
          <Link to="/cookie-policy">Cookie Policy</Link>
        </li>
      </ul>
    </nav>
  );
}
