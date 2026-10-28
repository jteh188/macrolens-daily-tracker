import type { ReactNode } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useGuest } from "@/state/guest-context";

/** Neutral loading (identical on server and first client render), accessible error, or content. */
export function GuestGate({ children }: { children: ReactNode }) {
  const { status, error, retry } = useGuest();
  if (status === "loading") {
    return (
      <div role="status" aria-live="polite" className="space-y-4" data-testid="guest-loading">
        <span className="sr-only">Loading your guest data…</span>
        <div className="h-8 w-40 animate-pulse rounded-lg bg-secondary" aria-hidden />
        <div className="h-40 animate-pulse rounded-3xl bg-card" aria-hidden />
        <div className="h-24 animate-pulse rounded-3xl bg-card" aria-hidden />
      </div>
    );
  }
  if (status === "error" && error) {
    const needsRefresh = error.kind === "newer-version" || error.kind === "version-change";
    return (
      <div role="alert" className="rounded-3xl border border-destructive/60 bg-card p-5">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" aria-hidden />
          <div>
            <h2 className="font-display text-lg font-bold">Guest data unavailable</h2>
            <p className="mt-1 text-sm text-muted-foreground">{error.message}</p>
            {needsRefresh ? (
              <Button className="mt-4" onClick={() => window.location.reload()}>
                <RefreshCw /> Refresh page
              </Button>
            ) : error.kind !== "unavailable" ? (
              <Button className="mt-4" onClick={retry}>
                <RefreshCw /> Try again
              </Button>
            ) : null}
          </div>
        </div>
      </div>
    );
  }
  return <>{children}</>;
}

/** Non-blocking notice, e.g. another tab blocking a schema upgrade. */
export function GuestStatusBanner() {
  const { notice } = useGuest();
  if (!notice) return null;
  return (
    <p role="status" className="border-b border-border bg-secondary px-4 py-2 text-center text-sm">
      {notice}
    </p>
  );
}
