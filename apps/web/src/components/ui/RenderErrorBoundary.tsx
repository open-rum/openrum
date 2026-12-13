import { Component, type ReactNode } from "react";

/** Keeps a failed render contained and allows the failed subtree to remount. */
export class RenderErrorBoundary extends Component<{
  children: ReactNode;
  fallback: (reset: () => void) => ReactNode;
}> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  reset = () => this.setState({ failed: false });

  render() {
    return this.state.failed ? this.props.fallback(this.reset) : this.props.children;
  }
}
