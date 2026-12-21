import { useEffect, useState } from "react";
import useSWR from "swr";
import { AlertTriangle, Loader2, RefreshCw, Save } from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  fetchGydReserveMonitor,
  saveGydReserveWallets,
  type GydReserveMonitorData,
} from "@/lib/gydReserveMonitorApi";

const MONITOR_KEY = "admin-gyd-ethereum-reserve";

function walletText(data: GydReserveMonitorData) {
  return data.wallets.map((wallet) => wallet.address).join("\n");
}

function formattedTimestamp(value: string | null) {
  if (!value) return "Not observed";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Invalid timestamp" : date.toLocaleString();
}

export default function GydReserveMonitor() {
  const [walletInput, setWalletInput] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const { data, error, isLoading, mutate } = useSWR(MONITOR_KEY, fetchGydReserveMonitor, {
    shouldRetryOnError: false,
    refreshInterval: (current) => current?.status === "available" ? 60_000 : 0,
  });

  useEffect(() => {
    if (data && !dirty) setWalletInput(walletText(data));
  }, [data, dirty]);

  const save = async () => {
    const wallets = walletInput.split(/\r?\n/).map((address) => address.trim()).filter(Boolean);
    setSaving(true);
    try {
      await saveGydReserveWallets(wallets);
      setDirty(false);
      await mutate();
      toast.success("Reserve wallet list saved", {
        description: "Addresses are monitored only; saving does not verify custody or make them eligible collateral.",
      });
    } catch (saveError) {
      toast.error("Could not save reserve wallet list", {
        description: saveError instanceof Error ? saveError.message : "Request failed",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="rounded-xl border border-border bg-card p-5 sm:p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="text-base font-semibold">Ethereum reserve observation</h2>
          <p className="mt-1 max-w-3xl text-sm leading-relaxed text-muted-foreground">
            Read-only balances for the official Ethereum USD₮ contract, sampled at Ethereum&apos;s finalized block. These observations are gross wallet balances, not proof of ownership, unencumbered reserves, or collateral backing.
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" className="gap-2" onClick={() => void mutate()} disabled={isLoading}>
          <RefreshCw className="h-4 w-4" /> Refresh
        </Button>
      </div>

      <Alert className="mt-4">
        <AlertTriangle className="h-4 w-4" />
        <AlertTitle>Monitoring only · no financial actions</AlertTitle>
        <AlertDescription>
          This does not track deposits or redemptions, deduct liabilities, calculate a collateral ratio, prove wallet control, or enable minting. Do not represent the observed amount as verified GYD backing.
        </AlertDescription>
      </Alert>

      {error ? (
        <p role="alert" className="mt-4 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
          Reserve monitor is unavailable: {error instanceof Error ? error.message : "API unavailable"}.
        </p>
      ) : null}
      {data?.status === "awaiting-rpc" ? (
        <p role="status" className="mt-4 rounded-lg border border-border bg-secondary/50 p-3 text-sm text-muted-foreground">
          {data.notice || "The server-only GYD_ETHEREUM_RPC_URL is not configured. No other chain endpoint is used as a fallback."}
        </p>
      ) : null}
      {data?.status === "not-configured" ? (
        <p role="status" className="mt-4 rounded-lg border border-border bg-secondary/50 p-3 text-sm text-muted-foreground">
          No reserve wallet addresses are configured. Add the custody addresses below; registration alone does not establish ownership or control.
        </p>
      ) : null}
      {data?.status === "unavailable" ? (
        <p role="alert" className="mt-4 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
          {data.notice || "The configured provider could not verify finalized Ethereum state. Balances are unavailable."}
        </p>
      ) : null}

      {data?.status === "available" ? (
        <div className="mt-5 flex flex-col gap-4">
          <div className="rounded-lg border border-border p-4">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Total observed USD₮ · gross</p>
            <p className="mt-1 break-all font-mono text-2xl font-semibold">{data.totalBalance ?? "Unavailable"}</p>
            <p className="mt-1 text-xs text-muted-foreground">Ethereum mainnet · chain ID 1 · token decimals {data.tokenDecimals}</p>
          </div>
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full min-w-[32rem] text-left text-sm">
              <caption className="sr-only">Observed finalized USD₮ balances by configured Ethereum address</caption>
              <thead className="bg-secondary/50 text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th scope="col" className="px-4 py-3">Custody address</th>
                  <th scope="col" className="px-4 py-3 text-right">Observed USD₮</th>
                </tr>
              </thead>
              <tbody>
                {data.wallets.map((wallet) => (
                  <tr key={wallet.address} className="border-t border-border">
                    <th scope="row" className="break-all px-4 py-3 text-left font-mono text-xs font-normal">{wallet.address}</th>
                    <td className="px-4 py-3 text-right font-mono">{wallet.balance ?? "Unavailable"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Finalized block {data.finalizedBlock?.number.toLocaleString()} · {data.finalizedBlock?.hash} · observed {formattedTimestamp(data.observedAt)}
          </p>
        </div>
      ) : null}

      <div className="mt-5 border-t border-border pt-5">
        <label htmlFor="gyd-ethereum-reserve-wallets" className="text-sm font-medium">Ethereum custody wallet addresses</label>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          One address per line, up to 20. This is an administrator-maintained observation list, not a custody attestation.
        </p>
        <Textarea
          id="gyd-ethereum-reserve-wallets"
          className="mt-3 min-h-28 font-mono text-xs"
          value={walletInput}
          onChange={(event) => {
            setWalletInput(event.target.value);
            setDirty(true);
          }}
          placeholder="0x…"
          maxLength={20 * 43}
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          aria-describedby="gyd-ethereum-reserve-wallets-help"
        />
        <span id="gyd-ethereum-reserve-wallets-help" className="sr-only">Enter up to 20 Ethereum addresses, one per line.</span>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button type="button" className="gap-2" onClick={() => void save()} disabled={isLoading || saving || !data || !!error}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            Save observed addresses
          </Button>
          <span className="text-xs text-muted-foreground">
            {data?.updatedAt ? `List last updated ${formattedTimestamp(data.updatedAt)}` : "No saved addresses"}
          </span>
        </div>
      </div>
    </section>
  );
}
