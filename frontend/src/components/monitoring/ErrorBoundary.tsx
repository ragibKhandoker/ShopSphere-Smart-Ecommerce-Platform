import { Component, type ErrorInfo, type ReactNode } from 'react';
import { logError } from '../../monitoring/errorLogger.ts';
import ErrorFallback from './ErrorFallback.tsx';

export interface FallbackProps {
  error: Error;
  /** The report's id; undefined when nothing was reported (monitoring off). */
  reference?: string;
  /** Clears the error and draws the children again. */
  reset: () => void;
  /** Trying again hasn't helped (MAX_RETRIES times): offer a reload instead. */
  stuck: boolean;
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

/** Tries after which drawing the same thing again is pointless. */
export const MAX_RETRIES = 2;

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
  private retries = 0;

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    const reference = logError(error, { area: this.props.area, componentStack: info.componentStack });
    if (reference) this.setState({ reference });
  }

  componentDidUpdate(prev: Props) {
    if (prev.resetKey === this.props.resetKey) return;
    this.retries = 0;
    if (this.state.error) this.setState({ error: null, reference: undefined });
  }

  reset = () => {
    this.retries += 1;
    this.setState({ error: null, reference: undefined });
  };

  render() {
    const { error, reference } = this.state;
    if (!error) return this.props.children;
    const { fallback } = this.props;
    const stuck = this.retries >= MAX_RETRIES;
    if (typeof fallback === 'function') return fallback({ error, reference, reset: this.reset, stuck });
    if (fallback !== undefined) return fallback;
    return (
      <ErrorFallback
        variant="section"
        message="This part couldn’t be shown. The rest of the page still works."
        reference={reference}
        onRetry={this.reset}
        stuck={stuck}
      />
    );
  }
}
