import { Component, type ErrorInfo, type ReactNode } from "react";
import { Button } from "@/components/ui/button";

interface State {
  error: Error | null;
}

/** Shown only if the app fails to start; the CRM itself is unchanged. */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("HEX CRM failed to start", error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-background p-6 text-center text-foreground">
        <h1 className="m-0 text-xl font-black">HEX CRM couldn't start</h1>
        <p className="m-0 max-w-md text-sm text-muted-foreground">{this.state.error.message}</p>
        <Button onClick={() => location.reload()}>Reload</Button>
      </div>
    );
  }
}
