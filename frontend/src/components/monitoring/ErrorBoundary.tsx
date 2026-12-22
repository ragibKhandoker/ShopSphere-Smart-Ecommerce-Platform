import { Component, type ErrorInfo, type ReactNode } from 'react';
import { reportError } from '../../monitoring/sentry.ts';
import ErrorFallback from './ErrorFallback.tsx';

export interface FallbackProps {
  error: Error;
  /** The report's id; undefined when nothing was reported (monitoring off). */
  reference?: string;
  /** Clears the error and draws the children again. */
  reset: () => void;
}

interface Props {
  /** Where this boundary sits, for the report (`area` tag): "app", "cart drawer", "product reviews"... */
  area: string;
  children: ReactNode;
  /**
   * What is shown instead: a function of the error, or a fixed element; null hides the part altogether (for
   * extras the page works without). Default: a compact "couldn't be shown" card with Try again.
   */
  fallback?: ((props: FallbackProps) => ReactNode) | ReactNode;
  /** A new value clears the error (e.g. the page's path), so moving on works again. */
  resetKey?: string | number;
}

interface State {
  error: Error | null;
  reference?: string;
}

/**
 * Catches what a part of the page throws while drawing, so the rest of the shop keeps working, and reports it
 * (docs/MONITORING.md). Errors in event handlers and fetches aren't caught here: those show their own messages.
 */
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[${this.props.area}]`, error);
    const reference = reportError(error, { area: this.props.area, componentStack: info.componentStack });
    if (reference) this.setState({ reference });
  }

  componentDidUpdate(prev: Props) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.reset();
  }

  reset = () => this.setState({ error: null, reference: undefined });

  render() {
    const { error, reference } = this.state;
    if (!error) return this.props.children;
    const { fallback } = this.props;
    if (typeof fallback === 'function') return fallback({ error, reference, reset: this.reset });
    if (fallback !== undefined) return fallback;
    return (
      <ErrorFallback
        variant="section"
        message="This part couldn’t be shown. The rest of the page still works."
        reference={reference}
        onRetry={this.reset}
      />
    );
  }
}
