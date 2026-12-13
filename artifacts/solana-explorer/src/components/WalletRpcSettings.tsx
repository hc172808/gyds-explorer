import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fetchWalletRpcSettings, saveWalletRpcSettings } from "@/lib/networkApi";

export default function WalletRpcSettings() {
  const queryClient = useQueryClient();
  const [network, setNetwork] = useState<"mainnet" | "testnet">("mainnet");
  const [draft, setDraft] = useState<{ primary: string; fallback: string } | null>(null);
  const settings = useQuery({ queryKey: ["wallet-rpc-settings", network], queryFn: () => fetchWalletRpcSettings(network), retry: false });
  const primary = draft?.primary ?? settings.data?.rpcUrls[0] ?? "";
  const fallback = draft?.fallback ?? settings.data?.rpcUrls[1] ?? "";
  const save = useMutation({
    mutationFn: saveWalletRpcSettings,
    onSuccess: async (saved) => {
      queryClient.setQueryData(["wallet-rpc-settings", saved.network], saved);
      await queryClient.invalidateQueries({ queryKey: ["wallet-rpc-settings"] });
      setDraft(null);
      toast.success("Wallet RPC URLs saved", { description: "New network imports and manual setup details now use these URLs." });
    },
    onError: (error) => toast.error(error.message),
  });
  return (
    <section className="bg-card border border-border rounded-xl p-5 space-y-4">
      <div>
        <h2 className="text-sm font-semibold">Wallet network RPC URLs</h2>
        <p className="mt-1 text-xs text-muted-foreground">These public URLs are shared with every user when adding the network, importing assets, or deploying tokens. Private node addresses stay separate.</p>
      </div>
      <label className="block text-xs space-y-1.5">
        <span>Wallet network</span>
        <select aria-label="Wallet network" value={network} disabled={save.isPending} onChange={(event) => { setNetwork(event.target.value as "mainnet" | "testnet"); setDraft(null); }} className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm">
          <option value="mainnet">Mainnet</option><option value="testnet">Testnet</option>
        </select>
      </label>
      {settings.isPending ? <p className="text-xs text-muted-foreground">Loading wallet RPC settings…</p> : settings.isError ? <p role="alert" className="text-xs text-destructive">{settings.error.message}</p> : <>
        <label className="block text-xs space-y-1.5"><span>Public wallet RPC URL</span>
          <Input aria-label="Public wallet RPC URL" value={primary} disabled={save.isPending} onChange={(event) => setDraft({ primary: event.target.value, fallback })} placeholder="https://rpc.netlifegy.com" className="font-mono text-xs" />
        </label>
        <label className="block text-xs space-y-1.5"><span>Public wallet fallback RPC URL (optional)</span>
          <Input aria-label="Public wallet fallback RPC URL" value={fallback} disabled={save.isPending} onChange={(event) => setDraft({ primary, fallback: event.target.value })} placeholder="https://rpc2.netlifegy.com" className="font-mono text-xs" />
        </label>
        <p className="text-xs text-muted-foreground">Use public HTTPS addresses, not 127.0.0.1 or a peer port such as 30303. Existing wallet networks may need their RPC URL updated manually.</p>
        <div className="flex items-center gap-3">
          <Button disabled={!draft || !primary.trim() || save.isPending} onClick={() => save.mutate({ network, rpcUrls: [primary.trim(), fallback.trim()].filter(Boolean) })}>{save.isPending ? "Saving wallet RPCs…" : "Save wallet RPC URLs"}</Button>
          <Link to="/wallet/setup" className="text-xs text-primary">View wallet setup</Link>
        </div>
      </>}
    </section>
  );
}