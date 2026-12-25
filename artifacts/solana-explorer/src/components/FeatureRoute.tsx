import type { ReactNode } from "react";
import NotFound from "@/pages/NotFound";
import { useFeatureAvailability } from "@/lib/useFeatureAvailability";

export default function FeatureRoute({ featureId, children }: { featureId: string; children: ReactNode }) {
  const { isEnabled, isLoading, hasNoFeatureList, isRetrying, retry } = useFeatureAvailability();
  if (isLoading) return <div className="min-h-[40vh]" aria-busy="true" />;
  if (isEnabled(featureId)) return <>{children}</>;
  // Without the feature list we can't tell "turned off" from "server problem",
  // so say so instead of showing a misleading 404.
  if (hasNoFeatureList) return <FeatureCheckFailed onRetry={retry} isRetrying={isRetrying} />;
  return <NotFound />;
}

function FeatureCheckFailed({ onRetry, isRetrying }: { onRetry: () => void; isRetrying: boolean }) {
  return (
    <div className="flex min-h-[60vh] items-center justify-center px-4">
      <div className="max-w-md space-y-4 text-center" role="alert">
        <h1 className="text-2xl font-bold">Can&apos;t reach the explorer service</h1>
        <p className="text-muted-foreground">
          This page is available, but the explorer couldn&apos;t confirm it right now. Please try again in a moment.
        </p>
        <p className="text-sm text-muted-foreground">
          Server owners: run <code className="rounded bg-muted px-1">sudo bash check-services.sh</code> to see what failed.
        </p>
        <button
          type="button"
          onClick={onRetry}
          disabled={isRetrying}
          className="cursor-pointer rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {isRetrying ? "Checking..." : "Try again"}
        </button>
      </div>
    </div>
  );
}
