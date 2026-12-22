import { Component, type ReactNode } from 'react';
import OfflineScreen from './OfflineScreen.tsx';

interface Props {
  /** A new value (the page's path) clears the error, so moving to another page works again. */
  resetKey: string;
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/** A page's code that couldn't be downloaded: offline, or a deploy removed the old file. */
const isChunkError = (error: Error) =>
  /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS/i.test(
    error.message,
  );

// Around the pages (Layout): a page that fails to load shows a friendly screen instead of a blank app (docs/PWA.md).
// Offline: the offline screen. A missing file after a new version went live: one reload gets the new files.
export default class RouteErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidUpdate(prev: Props) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }

  componentDidCatch(error: Error) {
    // Online and the file is gone: a new version was deployed. Reload once (remembered for this tab: no loop).
    if (isChunkError(error) && navigator.onLine) {
      const key = 'ss_chunk_reload';
      if (sessionStorage.getItem(key) !== this.props.resetKey) {
        sessionStorage.setItem(key, this.props.resetKey);
        window.location.reload();
      }
    } else if (!isChunkError(error)) {
      console.error('[page]', error);
    }
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (isChunkError(error)) return <OfflineScreen onBack={() => window.location.reload()} />;
    return (
      <section className="container pwa-offline" role="alert">
        <div className="pwa-offline__card">
          <h1>Something went wrong</h1>
          <p>This page couldn’t be shown. Please try again.</p>
          <button type="button" className="btn btn--primary" onClick={() => window.location.reload()}>
            Reload the page
          </button>
        </div>
      </section>
    );
  }
}
