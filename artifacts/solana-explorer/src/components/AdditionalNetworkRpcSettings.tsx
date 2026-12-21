import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  fetchAdditionalNetworkRpcSettings,
  saveAdditionalNetworkRpcSettings,
  type AdditionalNetworkRpcSetting,
} from "@/lib/networkApi";

const emptyNetwork: AdditionalNetworkRpcSetting = {
  id: "",
  name: "",
  family: "evm",
  networkId: "",
  rpcUrls: [""],
};

export default function AdditionalNetworkRpcSettings() {
  const queryClient = useQueryClient();
  const settings = useQuery({
    queryKey: ["additional-network-rpc-settings"],
    queryFn: fetchAdditionalNetworkRpcSettings,
    retry: false,
  });
  const [draft, setDraft] = useState<AdditionalNetworkRpcSetting[] | null>(null);
  const networks = draft ?? settings.data ?? [];
  const save = useMutation({
    mutationFn: saveAdditionalNetworkRpcSettings,
    onSuccess: async (saved) => {
      queryClient.setQueryData(["additional-network-rpc-settings"], saved);
      await queryClient.invalidateQueries({ queryKey: ["additional-network-rpc-settings"] });
      setDraft(null);
      toast.success("Network RPC settings saved");
    },
    onError: (error) => toast.error(error.message),
  });

  const updateNetwork = (index: number, update: Partial<AdditionalNetworkRpcSetting>) => {
    setDraft(networks.map((network, current) => current === index ? { ...network, ...update } : network));
  };

  const updateRpc = (index: number, rpcIndex: number, value: string) => {
    setDraft(networks.map((network, current) => current === index
      ? { ...network, rpcUrls: network.rpcUrls.map((url, currentRpc) => currentRpc === rpcIndex ? value : url) }
      : network));
  };

  const validDraft = networks.every((network) =>
    network.id.trim() && network.name.trim() && network.rpcUrls[0]?.trim() &&
    network.rpcUrls.every((url) => !url.trim() || /^https:\/\//i.test(url.trim()))
  ) && new Set(networks.map((network) => network.id.trim().toLowerCase())).size === networks.length;

  return (
    <section className="rounded-xl border border-border bg-card p-5">
      <div className="mb-4">
        <h2 className="text-sm font-semibold">Additional network RPC settings</h2>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          Configure public RPC endpoints for Solana, BNB Smart Chain, or other networks. These are saved for administrative reference and future integrations; they do not add chain explorers, swaps, or pools.
        </p>
      </div>

      {settings.isPending ? <p className="text-sm text-muted-foreground">Loading network RPC settings…</p> : null}
      {settings.isError ? <p role="alert" className="text-sm text-destructive">{settings.error.message}</p> : null}
      {settings.data ? (
        <div className="flex flex-col gap-4">
          {networks.map((network, index) => (
            <fieldset key={`${network.id || "network"}-${index}`} className="flex flex-col gap-3 rounded-lg border border-border p-4">
              <legend className="px-1 text-xs font-medium">Network {index + 1}</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1.5 text-xs">
                  <span>Network name</span>
                  <Input aria-label={`Network ${index + 1} name`} value={network.name} maxLength={80} onChange={(event) => updateNetwork(index, { name: event.target.value })} placeholder="BNB Smart Chain Mainnet" />
                </label>
                <label className="flex flex-col gap-1.5 text-xs">
                  <span>Network ID</span>
                  <Input aria-label={`Network ${index + 1} ID`} value={network.id} maxLength={64} onChange={(event) => updateNetwork(index, { id: event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "") })} placeholder="bsc-mainnet" />
                </label>
                <label className="flex flex-col gap-1.5 text-xs">
                  <span>Network family</span>
                  <select aria-label={`Network ${index + 1} family`} value={network.family} onChange={(event) => updateNetwork(index, { family: event.target.value as AdditionalNetworkRpcSetting["family"] })} className="h-10 rounded-md border border-border bg-background px-3 text-sm">
                    <option value="evm">EVM compatible</option>
                    <option value="solana">Solana</option>
                    <option value="other">Other</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1.5 text-xs">
                  <span>{network.family === "evm" ? "Chain ID" : "Cluster / network identifier"}</span>
                  <Input aria-label={`Network ${index + 1} identifier`} value={network.networkId} maxLength={100} onChange={(event) => updateNetwork(index, { networkId: event.target.value })} placeholder={network.family === "evm" ? "56" : "mainnet-beta"} />
                </label>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1.5 text-xs">
                  <span>Primary public HTTPS RPC URL</span>
                  <Input aria-label={`Network ${index + 1} primary RPC URL`} value={network.rpcUrls[0] ?? ""} onChange={(event) => updateRpc(index, 0, event.target.value)} placeholder="https://rpc.example.net" className="font-mono text-xs" />
                </label>
                <label className="flex flex-col gap-1.5 text-xs">
                  <span>Fallback public HTTPS RPC URL (optional)</span>
                  <Input aria-label={`Network ${index + 1} fallback RPC URL`} value={network.rpcUrls[1] ?? ""} onChange={(event) => updateRpc(index, 1, event.target.value)} placeholder="https://backup-rpc.example.net" className="font-mono text-xs" />
                </label>
              </div>
              <div className="flex justify-end">
                <Button type="button" variant="outline" size="sm" onClick={() => setDraft(networks.filter((_, current) => current !== index))}>
                  <Trash2 data-icon="inline-start" />Remove network
                </Button>
              </div>
            </fieldset>
          ))}

          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" variant="outline" onClick={() => setDraft([...networks, { ...emptyNetwork, rpcUrls: [...emptyNetwork.rpcUrls] }])} disabled={networks.length >= 50 || save.isPending}>
              <Plus data-icon="inline-start" />Add network
            </Button>
            <Button type="button" onClick={() => save.mutate(networks.map((network) => ({ ...network, id: network.id.trim().toLowerCase(), name: network.name.trim(), networkId: network.networkId.trim(), rpcUrls: network.rpcUrls.map((url) => url.trim()).filter(Boolean) })))} disabled={!draft || !validDraft || save.isPending}>
              {save.isPending ? "Saving RPC settings…" : "Save network RPC settings"}
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
