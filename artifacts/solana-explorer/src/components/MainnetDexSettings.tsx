import { useEffect, useState } from "react";
import useSWR, { mutate } from "swr";
import { AlertTriangle, Loader2, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  fetchMainnetDexConfig,
  fetchTestnetFaucetConfig,
  saveMainnetDexConfig,
  saveTestnetFaucetConfig,
  type MainnetDexConfig,
} from "@/lib/dexSettingsApi";

const EMPTY_CONFIG: MainnetDexConfig = {
  chainId: 198282,
  enabled: false,
  routerAddress: "",
  routerAbi: [],
  wrappedNativeAddress: "",
  tokens: [],
};

const ROUTER_ABI_GUIDE = [
  "function getAmountsOut(uint256 amountIn,address[] path) view returns (uint256[] amounts)",
  "function swapExactETHForTokens(uint256 amountOutMin,address[] path,address to,uint256 deadline) payable returns (uint256[] amounts)",
  "function swapExactTokensForETH(uint256 amountIn,uint256 amountOutMin,address[] path,address to,uint256 deadline) returns (uint256[] amounts)",
  "function swapExactTokensForTokens(uint256 amountIn,uint256 amountOutMin,address[] path,address to,uint256 deadline) returns (uint256[] amounts)",
];

export default function MainnetDexSettings() {
  const [config, setConfig] = useState<MainnetDexConfig>(EMPTY_CONFIG);
  const [abiText, setAbiText] = useState(JSON.stringify(ROUTER_ABI_GUIDE, null, 2));
  const [tokensText, setTokensText] = useState("[]");
  const [faucetAmount, setFaucetAmount] = useState("100");
  const [saving, setSaving] = useState(false);
  const { data: loadedSettings, isLoading: loading, error: loadError } = useSWR(
    "admin-mainnet-dex-and-faucet-settings",
    async () => Promise.all([fetchMainnetDexConfig(), fetchTestnetFaucetConfig()]),
  );

  useEffect(() => {
    if (!loadedSettings) return;
    const [dex, faucet] = loadedSettings;
    setConfig(dex);
    setAbiText(JSON.stringify(dex.routerAbi.length ? dex.routerAbi : ROUTER_ABI_GUIDE, null, 2));
    setTokensText(JSON.stringify(dex.tokens, null, 2));
    setFaucetAmount(faucet.nativeAmount);
  }, [loadedSettings]);

  useEffect(() => {
    if (loadError) toast.error("Could not load DEX or faucet settings", { description: loadError instanceof Error ? loadError.message : "API unavailable" });
  }, [loadError]);

  const saveDex = async (enabled = config.enabled) => {
    let routerAbi: unknown[];
    let tokens: MainnetDexConfig["tokens"];
    try {
      const parsedAbi: unknown = JSON.parse(abiText);
      const parsedTokens: unknown = JSON.parse(tokensText);
      if (!Array.isArray(parsedAbi) || parsedAbi.some((item) =>
        (typeof item !== "string" && (!item || typeof item !== "object" || Array.isArray(item)))
      )) {
        throw new Error("ABI must be a JSON array of ABI fragments or human-readable function signatures.");
      }
      if (!Array.isArray(parsedTokens)) throw new Error("Tokens must be a JSON array of { symbol, address, decimals }.");
      routerAbi = parsedAbi as string[];
      tokens = parsedTokens as MainnetDexConfig["tokens"];
    } catch (error) {
      toast.error("Check the Mainnet router data", { description: error instanceof Error ? error.message : "Invalid JSON" });
      return;
    }

    setSaving(true);
    try {
      const saved = await saveMainnetDexConfig({ ...config, enabled, routerAbi, tokens });
      setConfig(saved);
      await mutate("mainnet-dex-config", saved, { revalidate: false });
      setAbiText(JSON.stringify(saved.routerAbi, null, 2));
      setTokensText(JSON.stringify(saved.tokens, null, 2));
      toast.success(enabled ? "Mainnet swaps enabled" : "Mainnet router settings saved", {
        description: "Enabling is an operator decision; this configuration is not an audit or deployment verification.",
      });
    } catch (error) {
      toast.error("Could not save Mainnet router settings", { description: error instanceof Error ? error.message : "Request failed" });
    } finally {
      setSaving(false);
    }
  };

  const saveFaucet = async () => {
    setSaving(true);
    try {
      const result = await saveTestnetFaucetConfig(faucetAmount);
      setFaucetAmount(result.nativeAmount);
      await mutate("testnet-faucet-amount", result, { revalidate: false });
      toast.success("Testnet faucet amount saved", { description: `${result.nativeAmount} TGYDS per wallet every 24 hours.` });
    } catch (error) {
      toast.error("Could not save faucet amount", { description: error instanceof Error ? error.message : "Request failed" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mb-6 flex flex-col gap-5">
      <section className="rounded-xl border border-border bg-card p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold">Mainnet router configuration</h2>
            <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
              Configure a verified, deployed V2-compatible router for chain 198282. Mainnet swaps remain off until you save complete router details and explicitly enable them.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-sm text-muted-foreground">{config.enabled ? "Enabled" : "Disabled"}</span>
            <Switch
              checked={config.enabled}
              disabled={loading || saving}
              aria-label="Enable Mainnet swaps"
              onCheckedChange={(enabled) => void saveDex(enabled)}
            />
          </div>
        </div>

        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-1.5 text-sm">
            <span>Mainnet chain ID</span>
            <Input value="198282" readOnly aria-label="Mainnet chain ID" className="font-mono" />
          </label>
          <label className="flex flex-col gap-1.5 text-sm">
            <span>Router contract address</span>
            <Input value={config.routerAddress} onChange={(event) => setConfig({ ...config, routerAddress: event.target.value })} placeholder="0x…" className="font-mono" />
          </label>
          <label className="flex flex-col gap-1.5 text-sm sm:col-span-2">
            <span>Wrapped-native token address</span>
            <Input value={config.wrappedNativeAddress} onChange={(event) => setConfig({ ...config, wrappedNativeAddress: event.target.value })} placeholder="0x…" className="font-mono" />
          </label>
          <label className="flex flex-col gap-1.5 text-sm sm:col-span-2">
            <span>Router ABI / interface (paste JSON ABI or V2-compatible function signatures)</span>
            <Textarea value={abiText} onChange={(event) => setAbiText(event.target.value)} rows={8} spellCheck={false} className="font-mono text-xs" />
          </label>
          <label className="flex flex-col gap-1.5 text-sm sm:col-span-2">
            <span>Supported token contracts (JSON array: symbol, address, decimals)</span>
            <Textarea value={tokensText} onChange={(event) => setTokensText(event.target.value)} rows={7} spellCheck={false} placeholder={'[\n  {"symbol":"GYD","address":"0x…","decimals":6}\n]'} className="font-mono text-xs" />
          </label>
        </div>

        <div role="note" className="mt-4 flex gap-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <p className="text-muted-foreground">The app checks the chain, router bytecode, ABI methods, and token contract bytecode before swapping. This does not replace an independent security audit or verify that token addresses are official.</p>
        </div>
        <Button className="mt-4 gap-2" onClick={() => void saveDex()} disabled={loading || saving}>
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          Save router settings
        </Button>
      </section>

      <section className="rounded-xl border border-border bg-card p-5 sm:p-6">
        <h2 className="text-base font-semibold">Testnet faucet amount</h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Native TGYDS sent to each eligible wallet once every 24 hours. Defaults to 100 and is limited to 10,000 per claim. The TGYD token faucet remains at its contract-defined amount.
        </p>
        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
          <label className="flex w-full max-w-sm flex-col gap-1.5 text-sm">
            <span>Native TGYDS per claim</span>
            <Input inputMode="decimal" value={faucetAmount} onChange={(event) => setFaucetAmount(event.target.value)} placeholder="100" />
          </label>
          <Button className="gap-2" onClick={() => void saveFaucet()} disabled={loading || saving}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            Save faucet amount
          </Button>
        </div>
      </section>
    </div>
  );
}
