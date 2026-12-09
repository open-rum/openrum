import { Component, type ErrorInfo, type ReactNode } from "react";
import { getClient } from "./index.ts";

/**
 * React errors that never reach the window.
 *
 * In a production build an error an error boundary catches is only passed to
 * `console.error`, so the window listener never sees it. `ErrorBoundary`
 * reports what it catches; `reactErrorHandler` does the same for React 19's
 * `createRoot` and `hydrateRoot` error options. An error both of them see, or
 * one that also reaches the window, is reported once.
 */

export interface FallbackProps {
  error: unknown;
  componentStack: string;
  /** Renders the children again. */
  resetError(): void;
}

export interface ErrorBoundaryProps {
  children?: ReactNode;
  /** Rendered instead of the children after an error. Defaults to nothing. */
  fallback?: ReactNode | ((props: FallbackProps) => ReactNode);
  /** Called after the error is reported. */
  onError?(error: unknown, componentStack: string): void;
}

interface ErrorBoundaryState {
  caught: boolean;
  error: unknown;
  componentStack: string;
}

const initialState: ErrorBoundaryState = { caught: false, error: undefined, componentStack: "" };

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state = initialState;

  static getDerivedStateFromError(error: unknown): Partial<ErrorBoundaryState> {
    return { caught: true, error };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    const componentStack = info.componentStack ?? "";
    captureReactError(error, info, "react.error_boundary");
    this.setState({ componentStack });
    this.props.onError?.(error, componentStack);
  }

  resetError = (): void => this.setState(initialState);

  override render(): ReactNode {
    if (!this.state.caught) return this.props.children;
    const { fallback } = this.props;
    if (typeof fallback !== "function") return fallback ?? null;
    return fallback({
      error: this.state.error,
      componentStack: this.state.componentStack,
      resetError: this.resetError,
    });
  }
}

export interface ReactErrorInfo {
  componentStack?: string | null;
  /** Present in React 19's `onCaughtError`: the boundary that caught the error. */
  errorBoundary?: unknown;
}

/**
 * Reports an error with its component stack. Call it from your own boundary's
 * `componentDidCatch`; `ErrorBoundary` and `reactErrorHandler` already do.
 */
export function captureReactError(
  error: unknown,
  info?: ReactErrorInfo,
  mechanism = "react.error_boundary",
): void {
  const frames = componentFrames(info?.componentStack);
  getClient()?.captureError(error, {
    mechanism,
    // A boundary rendered its fallback; an uncaught error unmounted the root.
    handled: mechanism === "react.error_boundary" || Boolean(info?.errorBoundary),
    ...(frames.length
      ? {
          breadcrumb: {
            category: "react.component_stack",
            message: fitLines(frames.map((frame) => frame.line)),
            level: "error" as const,
            data: { component: frames[0]!.name },
          },
        }
      : {}),
  });
}

/**
 * A handler for React 19's `onCaughtError`, `onUncaughtError` and
 * `onRecoverableError` root options. Without a callback it logs the error to
 * the console, which is what React does when the option is not set; an
 * uncaught error no longer reaches the window, so it is reported only here.
 */
export function reactErrorHandler(
  callback?: (error: unknown, info: ReactErrorInfo) => void,
): (error: unknown, info: ReactErrorInfo) => void {
  return (error, info) => {
    captureReactError(
      error,
      info,
      info && "errorBoundary" in info ? "react.caught_error" : "react.root_error",
    );
    if (callback) callback(error, info);
    else console.error(error);
  };
}

interface ComponentFrame {
  name: string;
  line: string;
}

// Chrome `at Name (url:1:2)`, Firefox and Safari `Name@url:1:2`, older React `in Name`.
const framePattern = /^\s*(?:at\s+|in\s+)?([^\s@(]+)\s*(?:\(([^)]*)\)|@(\S+))?/;

function componentFrames(stack: string | null | undefined): ComponentFrame[] {
  if (!stack) return [];
  const frames: ComponentFrame[] = [];
  for (const raw of stack.split("\n", 40)) {
    if (!raw.trim()) continue;
    const match = framePattern.exec(raw);
    if (!match) continue;
    const name = match[1]!;
    const location = withoutOrigin(match[2] ?? match[3]);
    frames.push({ name, line: location ? `${name} (${location})` : name });
  }
  return frames;
}

/** Keeps the path, line and column of a frame: the origin is the page's own. */
function withoutOrigin(location: string | undefined): string {
  if (!location) return "";
  return location.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]+/i, "").replace(/[?#][^:]*/, "");
}

/** Whole lines, innermost first, within a breadcrumb's 512 characters. */
function fitLines(lines: string[]): string {
  let message = "";
  for (const line of lines) {
    const next = message ? `${message}\n${line}` : line;
    if (next.length > 512) break;
    message = next;
  }
  return message || lines[0]!.slice(0, 512);
}
