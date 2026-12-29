import { Component, type ErrorInfo, type ReactNode } from "react";
import { captureException } from "./index.ts";

export interface OpenRUMErrorBoundaryProps {
  children: ReactNode;
  fallback?: ReactNode | ((props: { error: Error; resetError: () => void }) => ReactNode);
  onError?: (error: Error, info: ErrorInfo) => void;
}

interface OpenRUMErrorBoundaryState {
  error: Error | null;
}

export class OpenRUMErrorBoundary extends Component<
  OpenRUMErrorBoundaryProps,
  OpenRUMErrorBoundaryState
> {
  override state: OpenRUMErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): OpenRUMErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    captureException(error, {
      handled: true,
      mechanism: "react.error_boundary",
    });
    this.props.onError?.(error, info);
  }

  readonly #resetError = (): void => {
    this.setState({ error: null });
  };

  override render(): ReactNode {
    const { error } = this.state;
    if (error) {
      const { fallback } = this.props;
      if (typeof fallback === "function") {
        return fallback({ error, resetError: this.#resetError });
      }
      return fallback ?? null;
    }
    return this.props.children;
  }
}
