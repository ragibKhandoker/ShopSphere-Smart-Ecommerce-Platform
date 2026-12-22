import { Component, type ErrorInfo, type ReactNode } from 'react';
import { reportError } from '../../monitoring/sentry.ts';
import ErrorFallback from '../monitoring/ErrorFallback.tsx';
import OfflineScreen from './OfflineScreen.tsx';

interface Props {
  /** A new value (the page's path) clears the error, so moving to another page works again. */
  resetKey: string;
  children: ReactNode;
}

interface State {
  error: Error | null;
  /** The error report's id, shown as the shopper's reference (docs/MONITORING.md). */
  reference?: string;
}

/** A page's code that couldn't be downloaded: offline, or a deploy removed the old file. */
const isChunkError = (error: Error) =>
  /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS/i.test(
    error.message,
  );

// Around the pages (Layout): a page that fails to load shows a friendly screen instead of a blank app (docs/PWA.md).
// Offline: the offline screen. A missing file after a new version went live: one reload gets the new files.
// Anything else is a bug in the page: reported to error monitoring, with the reference shown (docs/MONITORING.md).
export default class RouteErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidUpdate(prev: Props) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null, reference: undefined });
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    const tags = { route: this.props.resetKey.replace(/\/[0-9a-f]{24}(?=\/|$)/gi, '/:id') };
    if (isChunkError(error)) {
      if (!navigator.onLine) return;
      // Online and the file is gone: a new version was deployed. Reload once (remembered for this tab: no loop).
      const key = 'ss_chunk_reload';
      if (sessionStorage.getItem(key) !== this.props.resetKey) {
        sessionStorage.setItem(key, this.props.resetKey);
        window.location.reload();
        return;
      }
      // Still missing after the reload: worth knowing (a broken deploy, or a CDN problem).
      reportError(error, { area: 'route', level: 'warning', tags: { ...tags, kind: 'chunk-load' } });
      return;
    }
    console.error('[page]', error);
    const reference = reportError(error, { area: 'route', tags, componentStack: info.componentStack });
    if (reference) this.setState({ reference });
  }

  retry = () => this.setState({ error: null, reference: undefined });

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (isChunkError(error)) return <OfflineScreen onBack={() => window.location.reload()} />;
    return (
      <div className="container">
        <ErrorFallback
          message="This page couldn’t be shown. Please try again, or go back to the homepage. If it keeps happening, contact support."
          reference={this.state.reference}
          onRetry={this.retry}
        />
      </div>
    );
  }
}
