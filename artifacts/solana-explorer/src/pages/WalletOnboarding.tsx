import { useEffect, useMemo, useState } from "react";
import { AlertCircle, CheckCircle2, Copy, ExternalLink, KeyRound, Smartphone, WalletCards } from "lucide-react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useNetwork } from "@/contexts/NetworkContext";
import { getNativeCoinForNetwork } from "@/lib/coins";
import { useQuery } from "@tanstack/react-query";
import { fetchWalletRpcSettings } from "@/lib/networkApi";
import {
  GYD_TOKEN,
  GYDS_NETWORK,
  addGydsNetwork,
  addGydToken,
  checkWalletRpc,
  createWalletNetworkConfig,
  getRpcUrls,
  getWalletError,
  isGydConfigured,
} from "@/lib/wallet";

type RpcCheck = {
  key: string;
  status: "checking" | "ready" | "error";
  error?: string;
};

const WalletOnboarding = () => {
  const { network, networkType } = useNetwork();
  const [busy, setBusy] = useState<"network" | "token" | null>(null);
  const [networkAddedKey, setNetworkAddedKey] = useState<string | null>(null);
  const [tokenAdded, setTokenAdded] = useState(false);
  const [detectedChainId, setDetectedChainId] = useState<bigint | null>(null);
  const [rpcCheck, setRpcCheck] = useState<RpcCheck>({ key: "", status: "checking" });

  const walletSettings = useQuery({
    queryKey: ["wallet-rpc-settings", networkType],
    queryFn: () => fetchWalletRpcSettings(networkType === "testnet" ? "testnet" : "mainnet"),
    enabled: networkType !== "custom",
    staleTime: 0,
    retry: false,
  });
  const rpcUrls = useMemo(() => networkType === "custom"
    ? getRpcUrls(network.rpcEndpoints[0] || "")
    : walletSettings.data?.rpcUrls || [], [networkType, network.rpcEndpoints[0], walletSettings.data]);
  const rpcEndpoint = rpcUrls.join("|");
  const expectedChainId = network.chainId === null ? undefined : BigInt(network.chainId);
  const chainId = expectedChainId ?? detectedChainId;
  const rpcCheckKey = `${networkType}:${network.chainId ?? "auto"}:${rpcEndpoint}`;
  const activeRpcCheck: RpcCheck = rpcCheck.key === rpcCheckKey
    ? rpcCheck
    : { key: rpcCheckKey, status: "checking" };
  const networkAdded = networkAddedKey === rpcCheckKey;
  const nativeCoin = getNativeCoinForNetwork(networkType);
  const walletNetwork = useMemo(
    () => createWalletNetworkConfig(networkType, chainId ?? BigInt(GYDS_NETWORK.chainId)),
    [chainId, networkType],
  );

  useEffect(() => {
    setDetectedChainId(null);
    let active = true;
    setNetworkAddedKey(null);

    if (!rpcUrls.length) {
      setRpcCheck({
        key: rpcCheckKey,
        status: networkType !== "custom" && walletSettings.isPending ? "checking" : "error",
        error: networkType === "custom"
          ? "Enter a custom RPC URL in the network selector before adding this network."
          : walletSettings.error?.message || "No wallet RPC URL has been configured by an administrator.",
      });
      return () => {
        active = false;
      };
    }

    setRpcCheck({ key: rpcCheckKey, status: "checking" });
    checkWalletRpc(rpcUrls, expectedChainId)
      .then(({ chainId: detected }) => {
        if (!active) return;
        setDetectedChainId(detected);
        setRpcCheck({ key: rpcCheckKey, status: "ready" });
      })
      .catch((error: unknown) => {
        if (!active) return;
        setDetectedChainId(null);
        setRpcCheck({
          key: rpcCheckKey,
          status: "error",
          error: getWalletError(error),
        });
      });
    return () => {
      active = false;
    };
  }, [expectedChainId, network.chainId, rpcCheckKey, rpcUrls, networkType, walletSettings.isPending, walletSettings.error]);

  const manualDetails = [
    ["Network name", walletNetwork.chainName],
    ["Chain ID", chainId === null ? "Not detected from RPC" : `${walletNetwork.chainId} (${chainId.toString()})`],
    ["RPC URL", rpcUrls[0] || "Waiting for RPC settings…"],
    ...(rpcUrls[1] ? [["Fallback RPC URL", rpcUrls[1]]] : []),
    ["Currency", `${walletNetwork.nativeCurrency.name} (${walletNetwork.nativeCurrency.symbol})`],
    ["Decimals", String(walletNetwork.nativeCurrency.decimals)],
    ["Block explorer", GYDS_NETWORK.blockExplorerUrl],
  ];

  const copy = async (value: string, label: string) => {
    await navigator.clipboard.writeText(value);
    toast.success(`${label} copied`);
  };

  const handleNetwork = async () => {
    setBusy("network");
    try {
      if (chainId === null) {
        throw new Error("Could not detect a chain ID from the selected RPC.");
      }
      await addGydsNetwork(rpcUrls, walletNetwork);
      setNetworkAddedKey(rpcCheckKey);
      toast.success(`${walletNetwork.chainName} added to your wallet`);
    } catch (error) {
      toast.error(getWalletError(error));
    } finally {
      setBusy(null);
    }
  };

  const handleToken = async () => {
    setBusy("token");
    try {
      await addGydToken();
      setTokenAdded(true);
      toast.success("GYD added to your wallet");
    } catch (error) {
      toast.error(getWalletError(error));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="container mx-auto max-w-5xl px-4 py-10">
      <div className="mb-8 max-w-2xl">
        <div className="flex items-center gap-3 mb-4">
          <img src="/assets/gyds-logo.png" alt="GYDSChain" className="h-12 w-12 rounded-2xl" />
          <div>
            <p className="text-xs uppercase tracking-[0.2em] text-primary">Wallet setup</p>
          <h1 className="text-3xl font-bold">Add {walletNetwork.chainName} to your wallet</h1>
          </div>
        </div>
        <p className="text-muted-foreground">
          Add the network first, then import GYD as a separate token. Your wallet
          will always ask you to approve each metadata request.
        </p>
        <p className="mt-2 text-sm text-muted-foreground">Network setup uses the public RPC URLs saved by your administrator.</p>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <section className="bg-card border border-border rounded-2xl p-6 glow-card">
          <div className="flex items-start justify-between gap-4 mb-6">
            <div>
              <p className="text-xs text-primary font-mono mb-2">STEP 01</p>
              <h2 className="text-xl font-semibold">Add the network</h2>
              <p className="text-sm text-muted-foreground mt-1">Native coin: GYDS</p>
            </div>
            <img src="/assets/gyds-logo.png" alt="" className="h-11 w-11 rounded-xl" />
          </div>
          <Button
            onClick={handleNetwork}
            disabled={busy !== null || chainId === null || rpcUrls.length === 0 || activeRpcCheck.status !== "ready"}
            className="w-full gap-2"
          >
            {networkAdded ? <CheckCircle2 className="h-4 w-4" /> : <WalletCards className="h-4 w-4" />}
            {busy === "network"
              ? "Waiting for wallet approval…"
              : activeRpcCheck.status === "checking"
                ? "Checking RPC…"
                : activeRpcCheck.status === "error"
                  ? "RPC unavailable"
                  : networkAdded
                    ? "Network added"
                    : `Add ${network.name}`}
          </Button>
          {activeRpcCheck.status === "error" && (
            <p role="alert" className="mt-3 text-sm text-destructive">
              {activeRpcCheck.error}
              {networkType === "mainnet" && " Ask an administrator to configure a reachable Mainnet RPC in Admin settings."}
            </p>
          )}
          {activeRpcCheck.status === "ready" && (
            <p className="mt-3 text-xs text-muted-foreground">
              RPC verified on chain {chainId?.toString()} with live block reads.
            </p>
          )}
          <p className="mt-3 text-xs text-muted-foreground flex gap-2">
            <Smartphone className="h-4 w-4 shrink-0" />
          Works with compatible browser wallets. Mobile wallets may need their
          in-app browser. The public proxy URL is stable; server-only upstream
          endpoint details remain available only to administrators.
          </p>
        </section>

        <section className="bg-card border border-border rounded-2xl p-6">
          <div className="flex items-start justify-between gap-4 mb-6">
            <div>
              <p className="text-xs text-accent font-mono mb-2">STEP 02</p>
              <h2 className="text-xl font-semibold">Import GYD</h2>
              <p className="text-sm text-muted-foreground mt-1">ERC-20 token on GYDSChain</p>
            </div>
            <img src="/assets/gyd-logo.png" alt="" className="h-11 w-11 rounded-xl" />
          </div>
          <Button onClick={handleToken} disabled={busy !== null || !isGydConfigured()} variant="outline" className="w-full gap-2">
            {tokenAdded ? <CheckCircle2 className="h-4 w-4" /> : <KeyRound className="h-4 w-4" />}
            {busy === "token" ? "Waiting for wallet…" : tokenAdded ? "Token added" : "Add GYD token"}
          </Button>
          {!isGydConfigured() && (
            <p className="mt-3 text-xs text-amber-300 flex gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              The verified GYD contract address will enable this button after deployment.
            </p>
          )}
          {isGydConfigured() && (
            <button onClick={() => copy(GYD_TOKEN.address, "GYD contract address")} className="mt-3 text-xs text-primary hover:underline font-mono truncate max-w-full">
              {GYD_TOKEN.address}
            </button>
          )}
        </section>
      </div>

      <section className="mt-5 bg-card border border-border rounded-2xl p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-lg font-semibold">Manual setup</h2>
            <p className="text-sm text-muted-foreground">Use these details when one-click setup is unavailable. The network connection is managed securely by GYDSChain.</p>
          </div>
          <Button variant="ghost" size="sm" onClick={() => copy(manualDetails.map(([key, value]) => `${key}: ${value}`).join("\n"), "network details")} className="gap-2">
            <Copy className="h-4 w-4" /> Copy details
          </Button>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          {manualDetails.map(([key, value]) => (
            <div key={key} className="rounded-lg bg-secondary/50 border border-border p-3">
              <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{key}</p>
              <p className="mt-1 text-xs font-mono break-all">{value}</p>
            </div>
          ))}
        </div>
        <div className="mt-5 rounded-lg border border-border bg-secondary/30 p-4 text-sm text-muted-foreground">
          <p className="font-medium text-foreground mb-1">Important safety check</p>
          Confirm the chain ID is <span className="font-mono text-foreground">{chainId?.toString() ?? "not detected"}</span> before saving. Adding a network or token never sends funds.
        </div>
      </section>

      <div className="mt-6 flex flex-wrap gap-4 text-sm text-muted-foreground">
        <Link to="/terms" className="hover:text-foreground hover:underline">Read terms</Link>
        <Link to="/admin" className="hover:text-foreground hover:underline">Admin network settings</Link>
        <a href={walletNetwork.blockExplorerUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-foreground hover:underline">
          Open explorer <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </div>
    </div>
  );
};

export default WalletOnboarding;
