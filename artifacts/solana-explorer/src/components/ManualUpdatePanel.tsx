import { useCallback, useEffect, useState } from "react";
import { CheckCircle, GitPullRequestArrow, Loader2, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  fetchManualUpdateStatus,
  requestManualUpdate,
  type ManualUpdateStatus,
} from "@/lib/systemSettingsApi";

const POLL_INTERVAL_MS = 5_000;

const STATUS_LABELS: Record<ManualUpdateStatus["status"], string> = {
  idle: "No update has been requested yet",
  requested: "Queued — the server runner starts within a minute",
  running: "Pulling from Git and rebuilding…",
  succeeded: "Last update completed",
  failed: "Last update failed",
};

function formatTime(value: string | null) {
  return value ? new Date(value).toLocaleString() : null;
}

function shortCommit(value: string | null) {
  return value ? value.slice(0, 7) : null;
}

export default function ManualUpdatePanel() {
  const [status, setStatus] = useState<ManualUpdateStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (quiet = false) => {
    try {
      setStatus(await fetchManualUpdateStatus());
      setError(null);
    } catch (loadError) {
      // The API restarts during a rebuild, so polling errors are expected then.
      if (!quiet) setError(loadError instanceof Error ? loadError.message : "Could not load update status.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const active = status?.status === "requested" || status?.status === "running";

  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => { void load(true); }, POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [active, load]);

  const startUpdate = async () => {
    setSubmitting(true);
    try {
      setStatus(await requestManualUpdate());
      toast.success("Update queued", { description: "The server will pull from Git and rebuild shortly." });
    } catch (requestError) {
      toast.error("Could not start the update", {
        description: requestError instanceof Error ? requestError.message : "Request failed",
      });
      void load(true);
    } finally {
      setSubmitting(false);
    }
  };

  const disabled = loading || submitting || active || !status?.runnerInstalled;
  const state = status?.status ?? "idle";
  const finished = formatTime(status?.finishedAt ?? null);
  const fromCommit = shortCommit(status?.fromCommit ?? null);
  const toCommit = shortCommit(status?.toCommit ?? null);

  return (
    <section className="mt-6 rounded-xl border border-border bg-card p-5 sm:p-6" aria-labelledby="manual-update-heading">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="rounded-lg bg-primary/10 p-2.5 text-primary">
            <GitPullRequestArrow className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h2 id="manual-update-heading" className="text-base font-semibold">Update now</h2>
            <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted-foreground">
              Pull the latest code from Git, reinstall dependencies, rebuild the explorer and API, restart services, and check health. The site may be briefly unavailable while services restart.
            </p>
          </div>
        </div>

        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button disabled={disabled} className="gap-2">
              {submitting || active
                ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                : <GitPullRequestArrow className="h-4 w-4" aria-hidden="true" />}
              {active ? "Updating…" : "Pull & rebuild"}
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Pull from Git and rebuild?</AlertDialogTitle>
              <AlertDialogDescription>
                The server will fetch the latest commit, rebuild everything, and restart the API and indexer. Visitors may see a short interruption. Ubuntu packages are not upgraded and the server will not reboot.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={() => { void startUpdate(); }}>Start update</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>

      <div className="mt-5 rounded-lg border border-border bg-background/50 p-3" aria-live="polite">
        <div className="flex items-center gap-2">
          {state === "succeeded" && <CheckCircle className="h-4 w-4 text-primary" aria-hidden="true" />}
          {state === "failed" && <XCircle className="h-4 w-4 text-destructive" aria-hidden="true" />}
          {active && <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" />}
          <p className="text-sm font-medium">{loading ? "Checking…" : STATUS_LABELS[state]}</p>
        </div>
        {!loading && state !== "idle" && (
          <div className="mt-2 flex flex-col gap-1 text-xs leading-relaxed text-muted-foreground">
            {status?.message && <p className={state === "failed" ? "text-destructive" : undefined}>{status.message}</p>}
            {status?.requestedAt && (
              <p>
                Requested {formatTime(status.requestedAt)}
                {status.requestedBy ? ` by ${status.requestedBy.slice(0, 6)}…${status.requestedBy.slice(-4)}` : ""}
              </p>
            )}
            {finished && <p>Finished {finished}</p>}
            {fromCommit && toCommit && (
              <p className="font-mono">
                {fromCommit === toCommit ? `Already at ${toCommit}` : `${fromCommit} → ${toCommit}`}
              </p>
            )}
          </div>
        )}
      </div>

      {error && (
        <div role="alert" className="mt-4 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {error}
        </div>
      )}
      {!loading && status && !status.runnerInstalled && (
        <p className="mt-4 text-xs text-muted-foreground">
          The button stays unavailable until the update runner is installed. Run sudo ./update.sh once on the Ubuntu server.
        </p>
      )}
    </section>
  );
}
