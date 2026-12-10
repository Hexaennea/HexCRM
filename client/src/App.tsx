import { CrmShell } from "@/components/CrmShell";
import { ErrorBoundary } from "@/components/ErrorBoundary";

export default function App() {
  return (
    <ErrorBoundary>
      <CrmShell />
    </ErrorBoundary>
  );
}
