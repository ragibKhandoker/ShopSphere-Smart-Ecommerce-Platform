import type { ReactNode } from 'react';
import ErrorBoundary from './ErrorBoundary.tsx';
import ErrorFallback from './ErrorFallback.tsx';

/**
 * The last line (main.jsx): around the whole app, providers included, so a crash anywhere outside a page (the
 * header, a provider, the router) still ends on a friendly screen with a way out, never a blank window.
 * Pages have their own boundary (RouteErrorBoundary), which keeps the header and footer on screen.
 */
export default function AppErrorBoundary({ children }: { children: ReactNode }) {
  return (
    <ErrorBoundary
      area="app"
      fallback={({ reference, reset, stuck }) => (
        <div className="error-fallback-app">
          <ErrorFallback
            message="The shop ran into a problem and couldn’t continue. Please try again, or go back to the homepage. If it keeps happening, contact support."
            reference={reference}
            onRetry={reset}
            stuck={stuck}
          />
        </div>
      )}
    >
      {children}
    </ErrorBoundary>
  );
}
