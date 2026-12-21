import { useEffect, useState } from "react";
import useSWR, { mutate } from "swr";
import { AlertTriangle, Loader2, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  fetchGydCollateralDraft,
  saveGydCollateralDraft,
  type GydCollateralDraft,
  type GydCollateralDraftInput,
} from "@/lib/gydCollateralDraftApi";

const DRAFT_KEY = "admin-gyd-collateral-draft";

const EMPTY_DRAFT: GydCollateralDraftInput = {
  tokenAddress: "",
  tokenDecimals: "",
  tokenSourceUrl: "",
  feedAddress: "",
  feedDecimals: "",
  feedMaxAgeSeconds: "",
  feedSourceUrl: "",
  timelockAddress: "",
  emergencyPauserAddress: "",
  haircutBps: "",
  allocationBps: "",
  maxDeposit: "",
  maxMint: "",
  auditUrl: "",
  custodyPolicyUrl: "",
  redemptionPolicyUrl: "",
};

type DraftFieldKey = keyof GydCollateralDraftInput;

function DraftField({
  field,
  label,
  value,
  placeholder,
  hint,
  numeric = false,
  maxLength = 2048,
  onChange,
}: {
  field: DraftFieldKey;
  label: string;
  value: string;
  placeholder: string;
  hint?: string;
  numeric?: boolean;
  maxLength?: number;
  onChange: (field: DraftFieldKey, value: string) => void;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1.5 text-sm" htmlFor={field}>
      <span className="font-medium">{label}</span>
      <Input
        id={field}
        value={value}
        onChange={(event) => onChange(field, event.target.value)}
        placeholder={placeholder}
        maxLength={maxLength}
        inputMode={numeric ? "numeric" : undefined}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        className={numeric || field.toLowerCase().includes("address") ? "font-mono text-xs" : ""}
      />
      {hint ? <span className="text-xs leading-relaxed text-muted-foreground">{hint}</span> : null}
    </label>
  );
}

function entered(value: string) {
  return value.trim().length > 0;
}

function toDraftInput(value: GydCollateralDraft): GydCollateralDraftInput {
  return {
    tokenAddress: value.tokenAddress,
    tokenDecimals: value.tokenDecimals,
    tokenSourceUrl: value.tokenSourceUrl,
    feedAddress: value.feedAddress,
    feedDecimals: value.feedDecimals,
    feedMaxAgeSeconds: value.feedMaxAgeSeconds,
    feedSourceUrl: value.feedSourceUrl,
    timelockAddress: value.timelockAddress,
    emergencyPauserAddress: value.emergencyPauserAddress,
    haircutBps: value.haircutBps,
    allocationBps: value.allocationBps,
    maxDeposit: value.maxDeposit,
    maxMint: value.maxMint,
    auditUrl: value.auditUrl,
    custodyPolicyUrl: value.custodyPolicyUrl,
    redemptionPolicyUrl: value.redemptionPolicyUrl,
  };
}

export default function GydCollateralDraftSettings() {
  const [draft, setDraft] = useState<GydCollateralDraftInput>(EMPTY_DRAFT);
  const [saving, setSaving] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const { data, error, isLoading } = useSWR(DRAFT_KEY, fetchGydCollateralDraft, { shouldRetryOnError: false });

  useEffect(() => {
    if (!data || hydrated) return;
    setDraft(toDraftInput(data));
    setHydrated(true);
  }, [data, hydrated]);

  const update = (field: DraftFieldKey, value: string) => {
    setDraft((current) => ({ ...current, [field]: value }));
  };

  const save = async () => {
    setSaving(true);
    try {
      const saved = await saveGydCollateralDraft(draft);
      setDraft(toDraftInput(saved));
      await mutate(DRAFT_KEY, saved, { revalidate: false });
      toast.success("GYD collateral draft saved", {
        description: "Saved for review only. No live oracle or collateral operation was changed.",
      });
    } catch (saveError) {
      toast.error("Could not save GYD collateral draft", {
        description: saveError instanceof Error ? saveError.message : "Request failed",
      });
    } finally {
      setSaving(false);
    }
  };

  const status = (readyToEnter: boolean) => readyToEnter ? "Entered · verify independently" : "Missing";
  const requirementRows = [
    ["USDT contract and source", entered(draft.tokenAddress) && entered(draft.tokenSourceUrl)],
    ["USDT/USD feed and source", entered(draft.feedAddress) && entered(draft.feedSourceUrl) && entered(draft.feedMaxAgeSeconds)],
    ["Timelock and emergency pauser", entered(draft.timelockAddress) && entered(draft.emergencyPauserAddress)],
    ["Risk limits", entered(draft.haircutBps) && entered(draft.allocationBps) && entered(draft.maxDeposit) && entered(draft.maxMint)],
    ["Audit, custody, and redemption evidence", entered(draft.auditUrl) && entered(draft.custodyPolicyUrl) && entered(draft.redemptionPolicyUrl)],
  ] as const;

  return (
    <div className="mb-6 flex flex-col gap-5">
      <section className="rounded-xl border border-border bg-card p-5 sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="text-base font-semibold">GYD collateral and oracle draft</h2>
            <p className="mt-1 max-w-3xl text-sm leading-relaxed text-muted-foreground">
              Record proposed USDT collateral, Chainlink feed, governance, and evidence details for GYDSChain Mainnet. This is a review draft only; it does not configure contracts or enable protocol operations.
            </p>
          </div>
          <span className="w-fit rounded-full border border-border bg-secondary px-3 py-1 text-xs font-semibold text-foreground">DRAFT · NOT LIVE</span>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-3">
          <div className="rounded-lg border border-border p-4">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Network</p>
            <p className="mt-1 font-mono text-sm">GYDSChain Mainnet</p>
            <p className="font-mono text-xs text-muted-foreground">Chain ID 198282</p>
          </div>
          <div className="rounded-lg border border-border p-4">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Oracle preview</p>
            <p className="mt-1 font-mono text-lg">$1.00 USD</p>
            <p className="text-xs text-muted-foreground">Static demo value · not fetched or used</p>
          </div>
          <div className="rounded-lg border border-border p-4">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Collateral operations</p>
            <p className="mt-1 text-sm font-semibold">Disabled</p>
            <p className="text-xs text-muted-foreground">No mint, deposit, or redemption controls here</p>
          </div>
        </div>

        <div role="note" className="mt-4 flex gap-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <p className="leading-relaxed text-muted-foreground">
            The $1.00 figure is a static UI mock only. It is never returned by the API, written to an oracle, or used for collateral valuation. Entered addresses and evidence remain unverified until independently checked against authoritative sources and deployed contracts.
          </p>
        </div>
      </section>

      <section className="rounded-xl border border-border bg-card p-5 sm:p-6">
        <h2 className="text-base font-semibold">Asset and feed details</h2>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">Only save values that are intended for later verification. Blank fields are allowed while requirements are being collected.</p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <DraftField field="tokenAddress" label="USDT contract address" value={draft.tokenAddress} placeholder="0x…" hint="Must be a deployed USDT contract on chain 198282; address syntax alone does not verify issuer or code." onChange={update} maxLength={42} />
          <DraftField field="tokenDecimals" label="USDT token decimals" value={draft.tokenDecimals} placeholder="Verify from contract" hint="The GYD collateral registry supports 0–18 decimals." numeric onChange={update} maxLength={2} />
          <DraftField field="tokenSourceUrl" label="Official token source / explorer URL" value={draft.tokenSourceUrl} placeholder="https://…" hint="HTTPS URL to authoritative documentation or the verified contract page." onChange={update} />
          <DraftField field="feedAddress" label="Chainlink USDT/USD feed address" value={draft.feedAddress} placeholder="0x…" hint="Must be a deployed Chainlink V3-compatible USD feed on chain 198282." onChange={update} maxLength={42} />
          <DraftField field="feedDecimals" label="Feed decimals" value={draft.feedDecimals} placeholder="Verify from feed contract" hint="Must be confirmed from the feed contract; accepted range is 0–18." numeric onChange={update} maxLength={2} />
          <DraftField field="feedMaxAgeSeconds" label="Maximum feed age (seconds)" value={draft.feedMaxAgeSeconds} placeholder="Set reviewed freshness limit" hint="OracleRouter accepts a maximum of 30 days; select a stricter policy based on the feed heartbeat." numeric onChange={update} maxLength={8} />
          <DraftField field="feedSourceUrl" label="Official feed source / explorer URL" value={draft.feedSourceUrl} placeholder="https://…" hint="Include evidence for chain, pair denomination, decimals, and heartbeat." onChange={update} />
        </div>
      </section>

      <section className="rounded-xl border border-border bg-card p-5 sm:p-6">
        <h2 className="text-base font-semibold">Governance and risk draft</h2>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">These values are stored as review notes only. They do not assign contract roles, set oracle policy, or authorize funds.</p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <DraftField field="timelockAddress" label="TimelockController address" value={draft.timelockAddress} placeholder="0x…" hint="Must be the deployed, nonzero-delay governance timelock." onChange={update} maxLength={42} />
          <DraftField field="emergencyPauserAddress" label="Emergency pauser address" value={draft.emergencyPauserAddress} placeholder="0x…" hint="Separate from the timelock authority." onChange={update} maxLength={42} />
          <DraftField field="haircutBps" label="Collateral haircut (basis points)" value={draft.haircutBps} placeholder="0–10000" numeric onChange={update} maxLength={5} />
          <DraftField field="allocationBps" label="Allocation cap (basis points)" value={draft.allocationBps} placeholder="1–10000" numeric onChange={update} maxLength={5} />
          <DraftField field="maxDeposit" label="Maximum deposit (token base units)" value={draft.maxDeposit} placeholder="Positive integer" numeric onChange={update} maxLength={78} />
          <DraftField field="maxMint" label="Maximum mint (GYD base units)" value={draft.maxMint} placeholder="Positive integer" numeric onChange={update} maxLength={78} />
        </div>
      </section>

      <section className="rounded-xl border border-border bg-card p-5 sm:p-6">
        <h2 className="text-base font-semibold">Evidence and readiness</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          <DraftField field="auditUrl" label="Independent audit URL" value={draft.auditUrl} placeholder="https://…" onChange={update} />
          <DraftField field="custodyPolicyUrl" label="Custody / reserve evidence URL" value={draft.custodyPolicyUrl} placeholder="https://…" onChange={update} />
          <DraftField field="redemptionPolicyUrl" label="Redemption policy URL" value={draft.redemptionPolicyUrl} placeholder="https://…" onChange={update} />
        </div>
        <ul className="mt-5 grid gap-2 sm:grid-cols-2" aria-label="Draft requirements">
          {requirementRows.map(([label, complete]) => (
            <li key={label} className="flex items-start justify-between gap-3 rounded-lg border border-border px-3 py-2 text-sm">
              <span>{label}</span>
              <span className="shrink-0 text-right text-xs text-muted-foreground">{status(complete)}</span>
            </li>
          ))}
        </ul>
        <p className="mt-4 rounded-lg border border-border bg-secondary/50 p-3 text-sm leading-relaxed text-muted-foreground">
          Entered details are not marked verified automatically. Live setup still requires independent contract/feed verification, a reviewed controller and vault, tested reserve accounting and redemption, governance approval, and an audit. This dashboard has no activation control.
        </p>
        {error ? <p role="alert" className="mt-4 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">Draft settings are unavailable: {error instanceof Error ? error.message : "API unavailable"}. Saving is disabled until the saved draft can be loaded.</p> : null}
        {isLoading ? <p role="status" className="mt-4 text-sm text-muted-foreground">Loading saved draft…</p> : null}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button className="gap-2" onClick={() => void save()} disabled={isLoading || saving || !data || !!error}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            Save review draft
          </Button>
          <span className="text-xs text-muted-foreground">
            {data?.updatedAt ? `Last saved ${new Date(data.updatedAt).toLocaleString()}` : "No saved draft"}
          </span>
        </div>
      </section>
    </div>
  );
}
