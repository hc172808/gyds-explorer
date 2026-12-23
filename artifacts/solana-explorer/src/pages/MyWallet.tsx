import { useCallback, useEffect, useMemo, useState } from "react";
import { BrowserProvider, Contract, JsonRpcProvider, formatUnits, parseUnits } from "ethers";
import { ArrowDownToLine, ArrowLeft, ArrowLeftRight, ArrowUpFromLine, Coins, Copy, ExternalLink, Loader2, RefreshCw, Send, Wallet, X } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import useSWR from "swr";
import { fetchTestnetFaucetConfig } from "@/lib/dexSettingsApi";
import MainnetPriceChart from "@/components/MainnetPriceChart";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useNetwork } from "@/contexts/NetworkContext";
import { API_BASE, fetchCoinSettings, fetchNetworkNodes, fetchWalletRpcSettings, proxyRpcUrl, type CoinSetting, type PublicNetworkNode } from "@/lib/networkApi";
import { fetchTokenBalances, type TokenBalance } from "@/lib/useTokenDeploy";
import { getNativeCoinForNetwork, getTokenCoinForNetwork } from "@/lib/coins";
import { localTokenStorageKey, NETWORK_CHAIN_IDS } from "@/lib/networkConfig";
import {
  addGydsNetwork,
  addTokenToWallet,
  createWalletNetworkConfig,
  getEthereumProvider,
  getEthereumProviderForAccount,
  getRpcUrls,
  getWalletError,
  GYD_TOKEN,
  switchToGydsNetwork,
} from "@/lib/wallet";
import { dashboardPathFor, getStoredSession, signInWithWallet } from "@/lib/session";
import { getStoredToken } from "@/lib/featureGateApi";
import { toast } from "sonner";

const ERC20_TRANSFER_ABI = ["function transfer(address to, uint256 amount) returns (bool)"];
function defaultCoins(networkType: "mainnet" | "testnet" | "custom"): CoinSetting[] {
  const native = getNativeCoinForNetwork(networkType);
  const token = getTokenCoinForNetwork(networkType);
  return [
    { symbol: native.symbol, name: native.name, decimals: native.decimals, contractAddress: null, logoUrl: "/assets/gyds-logo.png", description: native.description },
    ...(token ? [{
      symbol: token.symbol,
      name: token.name,
      decimals: token.decimals,
      contractAddress: null,
      logoUrl: "/assets/gyd-logo.png",
      description: token.description,
    }] : []),
  ];
}

interface NetworkBalance {
  node: PublicNetworkNode;
  native: bigint | null;
  tokens: TokenBalance[];
  error?: string;
}

interface RegisteredToken {
  address: string;
  name: string;
  symbol?: string;
  decimals?: number;
}

interface WalletImportAsset {
  key: string;
  name: string;
  symbol: string;
  decimals: number;
  contractAddress: string | null;
  logoUrl?: string | null;
  isNative?: boolean;
}

function shortAddress(address: string) {
  return `${address.slice(0, 7)}…${address.slice(-5)}`;
}

function formatBalance(raw: bigint, decimals: number, maxFraction = 6) {
  const value = formatUnits(raw, decimals);
  const [whole, fraction] = value.split(".");
  const trimmed = fraction?.slice(0, maxFraction).replace(/0+$/, "");
  return trimmed ? `${Number(whole).toLocaleString()}.${trimmed}` : Number(whole).toLocaleString();
}

function qrUrl(address: string) {
  return `https://api.qrserver.com/v1/create-qr-code/?size=240x240&margin=8&data=${encodeURIComponent(address)}`;
}

export default function MyWallet() {
  const navigate = useNavigate();
  const { network, networkType, customRpcUrl } = useNetwork();
  const testnetRpcUrl = proxyRpcUrl(undefined, "testnet");
  const testnetNativeCoin = getNativeCoinForNetwork("testnet");
  const { data: faucetSettings } = useSWR(networkType === "testnet" ? "testnet-faucet-amount" : null, fetchTestnetFaucetConfig);
  const faucetNativeAmount = faucetSettings?.nativeAmount ?? "100";
  const isEmbedded = (() => {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  })();
  const [address, setAddress] = useState("");
  const [nodes, setNodes] = useState<PublicNetworkNode[]>([]);
  const [coins, setCoins] = useState<CoinSetting[]>(() => defaultCoins(networkType));
  const [balances, setBalances] = useState<NetworkBalance[]>([]);
  const [registeredTokens, setRegisteredTokens] = useState<RegisteredToken[]>([]);
  const [loading, setLoading] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState("");
  const [showSend, setShowSend] = useState(false);
  const [showReceive, setShowReceive] = useState(false);
  const [sendAsset, setSendAsset] = useState<string>(() => getNativeCoinForNetwork(networkType).symbol);
  const [sendTo, setSendTo] = useState("");
  const [sendAmount, setSendAmount] = useState("");
  const [sending, setSending] = useState(false);
  const [addingAsset, setAddingAsset] = useState("");
  const [requestingTestFunds, setRequestingTestFunds] = useState(false);

  const fallbackNode = useMemo<PublicNetworkNode>(() => ({
    id: 0,
    name: `GYDS ${network.name}`,
    type: "full",
    status: "configured",
    isActive: true,
  }), [network.name]);

  const loadConfiguration = useCallback(async () => {
    const [nodeResult, coinResult] = await Promise.allSettled([fetchNetworkNodes(), fetchCoinSettings()]);
    const rpcNodeTypes = new Set<PublicNetworkNode["type"]>(["main", "full", "lite", "rpc", "boost"]);
    const configuredNodes = nodeResult.status === "fulfilled"
      ? nodeResult.value.filter((node) => node.isActive && rpcNodeTypes.has(node.type))
      : [];
    setNodes(configuredNodes.length ? configuredNodes : [fallbackNode]);
    if (networkType === "mainnet" && coinResult.status === "fulfilled" && coinResult.value.length) {
      setCoins(coinResult.value);
    } else {
      setCoins(defaultCoins(networkType));
    }
    try {
      const raw = JSON.parse(localStorage.getItem(localTokenStorageKey()) || "[]") as RegisteredToken[];
      setRegisteredTokens(raw.filter((token) => /^0x[a-fA-F0-9]{40}$/.test(token.address)));
    } catch {
      setRegisteredTokens([]);
    }
  }, [fallbackNode, networkType]);

  useEffect(() => {
    loadConfiguration();
    const ethereum = getEthereumProvider();
    if (!ethereum) return;
    ethereum.request({ method: "eth_accounts" }).then((accounts) => {
      const first = Array.isArray(accounts) ? accounts[0] : "";
      if (typeof first === "string" && /^0x[a-fA-F0-9]{40}$/.test(first)) setAddress(first);
    }).catch(() => undefined);
  }, [loadConfiguration]);

  useEffect(() => {
    setSendAsset(getNativeCoinForNetwork(networkType).symbol);
  }, [networkType]);

  const connect = async () => {
    if (isEmbedded) {
      toast.info("Open the explorer in a new tab", {
        description: "Wallet extensions cannot sign in inside Replit's embedded preview.",
      });
      return;
    }
    setConnecting(true);
    try {
      const session = await signInWithWallet();
      setAddress(session.walletAddress);
      toast.success("Wallet signed in", { description: shortAddress(session.walletAddress) });
      navigate(dashboardPathFor(session));
    } catch (walletError) {
      toast.error(getWalletError(walletError));
    } finally {
      setConnecting(false);
    }
  };

  const loadBalances = useCallback(async () => {
    if (!address) return;
    setLoading(true);
    setError("");
    const activeNodes = networkType === "mainnet" && nodes.length ? nodes : [fallbackNode];
    const tokenAddresses = [
      ...(networkType === "mainnet" && GYD_TOKEN.address ? [GYD_TOKEN.address] : []),
      ...coins.map((coin) => coin.contractAddress).filter((address): address is string => Boolean(address)),
      ...registeredTokens.map((token) => token.address),
    ].filter((token, index, all) => all.indexOf(token) === index);
    const nextBalances = await Promise.all(activeNodes.map(async (node): Promise<NetworkBalance> => {
      try {
        const nodeRpc = networkType === "custom"
          ? customRpcUrl.trim()
          : networkType === "testnet"
            ? proxyRpcUrl(undefined, "testnet")
            : proxyRpcUrl(node.id, "mainnet");
        const provider = new JsonRpcProvider(nodeRpc, undefined, { batchMaxCount: 1 });
        const [native, tokens] = await Promise.all([
          provider.getBalance(address),
          tokenAddresses.length ? fetchTokenBalances(address, tokenAddresses, nodeRpc) : Promise.resolve([]),
        ]);
        return { node, native, tokens };
      } catch (balanceError) {
        return { node, native: null, tokens: [], error: getWalletError(balanceError) };
      }
    }));
    setBalances(nextBalances);
    if (nextBalances.every((result) => result.error)) setError("None of the configured RPC nodes could be reached.");
    setLoading(false);
  }, [address, coins, customRpcUrl, fallbackNode, networkType, nodes, registeredTokens]);

  useEffect(() => {
    if (address) loadBalances();
  }, [address, loadBalances]);

  const copy = async (value: string, label: string) => {
    await navigator.clipboard.writeText(value);
    toast.success(`${label} copied`);
  };

  const copyTestnetSetup = async () => {
    const setup = [
      "Network name: GYDS Private Testnet",
      `RPC URL: ${testnetRpcUrl}`,
      `Chain ID: ${NETWORK_CHAIN_IDS.testnet}`,
      `Currency symbol: ${testnetNativeCoin.symbol}`,
      `Currency decimals: ${testnetNativeCoin.decimals}`,
    ].join("\n");
    await navigator.clipboard.writeText(setup);
    toast.success("Private Testnet setup copied");
  };

  const requestTestnetFunds = async () => {
    if (networkType !== "testnet" || !address) return;
    setRequestingTestFunds(true);
    try {
      let session = getStoredSession();
      if (!session || session.walletAddress.toLowerCase() !== address.toLowerCase() || !getStoredToken()) {
        session = await signInWithWallet();
      }
      if (session.walletAddress.toLowerCase() !== address.toLowerCase()) {
        throw new Error("The signed-in wallet does not match the active wallet. Switch accounts and try again.");
      }
      const token = getStoredToken();
      if (!token) throw new Error("Your wallet session is missing. Sign in again to claim Testnet funds.");

      const response = await fetch(`${API_BASE}/faucet`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ address: session.walletAddress }),
      });
      const result = await response.json() as {
        nativeAmount?: string;
        nativeSymbol?: string;
        nativeTransactionHash?: string;
        tgydAmount?: string;
        tgydSymbol?: string;
        tgydTransactionHash?: string | null;
        warning?: string;
        error?: string;
      };
      if (!response.ok) throw new Error(result.error || "Could not request testnet funds.");
      if (!result.nativeTransactionHash) {
        throw new Error("The faucet did not return a native GYDS transaction.");
      }
      if (result.tgydTransactionHash) {
        toast.success(`${result.nativeAmount} ${result.nativeSymbol} and ${result.tgydAmount} ${result.tgydSymbol} sent`, {
          description: `TGYDS transaction: ${result.nativeTransactionHash}\nTGYD transaction: ${result.tgydTransactionHash}`,
        });
      } else if (result.warning?.toLowerCase().includes("transaction failed")) {
        toast.error("Partial Testnet claim", {
          description: `${result.nativeAmount ?? faucetNativeAmount} ${result.nativeSymbol ?? "TGYDS"} was sent. ${result.warning}`,
        });
      } else {
        toast.success(`${result.nativeAmount ?? faucetNativeAmount} ${result.nativeSymbol ?? "TGYDS"} sent`, {
          description: `${result.warning ?? "Testnet gas funds were sent."}\nTransaction: ${result.nativeTransactionHash}`,
        });
      }
      window.setTimeout(() => void loadBalances(), 6000);
    } catch (faucetError) {
      toast.error("Testnet funding failed", {
        description: faucetError instanceof Error ? faucetError.message : "Try again after checking the selected network.",
      });
    } finally {
      setRequestingTestFunds(false);
    }
  };

  const addAsset = async (asset: WalletImportAsset) => {
    setAddingAsset(asset.key);
    try {
      const provider = await getEthereumProviderForAccount(address);
      if (!provider) {
        throw new Error("Unlock the wallet that matches this address and try again.");
      }
      const selectedRpc = networkType === "custom" ? customRpcUrl.trim() : proxyRpcUrl(undefined, networkType);
      if (!selectedRpc) throw new Error("Set a custom RPC URL before adding this asset.");
      const walletRpcUrls = networkType === "custom" ? getRpcUrls(selectedRpc)
        : (await fetchWalletRpcSettings(networkType)).rpcUrls;
      const targetChainId = network.chainId === null
        ? (await new JsonRpcProvider(selectedRpc, undefined, { batchMaxCount: 1 }).getNetwork()).chainId
        : BigInt(network.chainId);
      if (networkType !== "custom") {
        await switchToGydsNetwork(provider, walletRpcUrls, networkType);
      } else {
        await addGydsNetwork(
          walletRpcUrls,
          createWalletNetworkConfig("custom", targetChainId),
          provider,
        );
        await provider.request({
          method: "wallet_switchEthereumChain",
          params: [{ chainId: `0x${targetChainId.toString(16)}` }],
        });
      }
      const activeChain = await provider.request({ method: "eth_chainId" });
      if (typeof activeChain !== "string" || BigInt(activeChain) !== targetChainId) {
        throw new Error(`The wallet did not switch to ${network.name}.`);
      }

      if (asset.isNative) {
        toast.success(`${network.name} is ready in your wallet`);
      } else if (asset.contractAddress) {
        await addTokenToWallet({
          address: asset.contractAddress,
          symbol: asset.symbol,
          decimals: asset.decimals,
          image: asset.logoUrl,
        }, provider);
        toast.success(`${asset.symbol} added to your wallet`);
      } else {
        throw new Error("This token does not have a registered contract address.");
      }
    } catch (error) {
      toast.error("Could not add asset to wallet", { description: getWalletError(error) });
    } finally {
      setAddingAsset("");
    }
  };

  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!address || !/^0x[0-9a-fA-F]{40}$/.test(sendTo)) {
      toast.error("Enter a valid recipient address");
      return;
    }
    if (!sendAmount || Number(sendAmount) <= 0) {
      toast.error("Enter an amount greater than zero");
      return;
    }
    const ethereum = getEthereumProvider();
    if (!ethereum) {
      toast.error("Connect a compatible browser wallet first");
      return;
    }
    setSending(true);
    try {
      const walletProvider = new BrowserProvider(ethereum);
      const selectedRpc = networkType === "custom"
        ? customRpcUrl.trim()
        : proxyRpcUrl(undefined, networkType);
      if (!selectedRpc) throw new Error("Set a custom RPC URL before sending.");
      const rpcNetwork = await new JsonRpcProvider(selectedRpc, undefined, { batchMaxCount: 1 }).getNetwork();
      const expectedChainId = network.chainId === null ? rpcNetwork.chainId : BigInt(network.chainId);
      if (rpcNetwork.chainId !== expectedChainId) {
        throw new Error(`Selected RPC is on chain ${rpcNetwork.chainId}; expected ${expectedChainId}.`);
      }
      const walletNetwork = await walletProvider.getNetwork();
      if (walletNetwork.chainId !== expectedChainId) {
        throw new Error(`Your wallet is on chain ${walletNetwork.chainId}. Switch it to ${network.name} (chain ${expectedChainId}) before sending.`);
      }
      const signer = await walletProvider.getSigner();
      let tx;
      if (sendAsset === nativeCoin.symbol) {
        tx = await signer.sendTransaction({ to: sendTo, value: parseUnits(sendAmount, nativeCoin.decimals) });
      } else {
        const registered = registeredTokens.find((token) => token.symbol?.toUpperCase() === sendAsset.toUpperCase());
        const coin = coins.find((token) => token.symbol.toUpperCase() === sendAsset.toUpperCase());
        const contractAddress = coin?.contractAddress
          || registered?.address
          || (networkType === "mainnet" && sendAsset.toUpperCase() === "GYD" ? GYD_TOKEN.address : null);
        if (!contractAddress) throw new Error(`The ${sendAsset} contract address has not been configured for ${network.name}.`);
        const decimals = coin?.decimals ?? registered?.decimals ?? 6;
        const contract = new Contract(contractAddress, ERC20_TRANSFER_ABI, signer);
        tx = await contract.transfer(sendTo, parseUnits(sendAmount, decimals));
      }
      toast.success("Transaction submitted", { description: tx.hash });
      setSendTo("");
      setSendAmount("");
      setShowSend(false);
      await tx.wait();
      toast.success("Transaction confirmed");
      loadBalances();
    } catch (sendError) {
      toast.error(getWalletError(sendError));
    } finally {
      setSending(false);
    }
  };

  const nativeMetadata = getNativeCoinForNetwork(networkType);
  const nativeCoin = coins.find((coin) => coin.symbol.toUpperCase() === nativeMetadata.symbol) || defaultCoins(networkType)[0];
  const tokenMetadata = getTokenCoinForNetwork(networkType);
  const stableCoin = tokenMetadata
    ? coins.find((coin) => coin.symbol.toUpperCase() === tokenMetadata.symbol) || defaultCoins(networkType).find((coin) => coin.symbol === tokenMetadata.symbol)!
    : undefined;
  const availableTokenSymbols = Array.from(new Set([
    ...coins.filter((coin) => coin.symbol.toUpperCase() !== nativeCoin.symbol && coin.contractAddress).map((coin) => coin.symbol),
    ...(networkType === "mainnet" && GYD_TOKEN.address ? ["GYD"] : []),
    ...registeredTokens.map((token) => token.symbol).filter((symbol): symbol is string => Boolean(symbol?.trim())),
  ]));
  const sendOptions = [nativeCoin.symbol, ...availableTokenSymbols];
  const walletImportAssets = useMemo<WalletImportAsset[]>(() => {
    const assets: WalletImportAsset[] = [{
      key: `native:${nativeCoin.symbol}`,
      name: nativeCoin.name,
      symbol: nativeCoin.symbol,
      decimals: nativeCoin.decimals,
      contractAddress: null,
      logoUrl: nativeCoin.logoUrl,
      isNative: true,
    }];
    const seen = new Set<string>();
    const addToken = (asset: WalletImportAsset) => {
      const addressKey = asset.contractAddress?.toLowerCase();
      if (!addressKey || !/^0x[a-f0-9]{40}$/.test(addressKey) || seen.has(addressKey)) return;
      seen.add(addressKey);
      assets.push(asset);
    };

    coins
      .filter((coin) => coin.symbol.toUpperCase() !== nativeCoin.symbol)
      .forEach((coin) => addToken({
        key: `token:${coin.symbol}:${coin.contractAddress || ""}`,
        name: coin.name,
        symbol: coin.symbol,
        decimals: coin.decimals,
        contractAddress: coin.contractAddress || (networkType === "mainnet" && coin.symbol.toUpperCase() === "GYD" ? GYD_TOKEN.address || null : null),
        logoUrl: coin.logoUrl,
      }));
    registeredTokens
      .filter((token): token is RegisteredToken & { symbol: string } => Boolean(token.symbol?.trim()))
      .forEach((token) => addToken({
        key: `token:${token.address}`,
        name: token.name,
        symbol: token.symbol.trim(),
        decimals: Number.isInteger(token.decimals) ? Number(token.decimals) : 6,
        contractAddress: token.address,
      }));
    return assets;
  }, [coins, nativeCoin, registeredTokens]);
  const portfolio = useMemo(() => {
    const source = balances.find((result) => !result.error && result.native !== null);
    if (!source || source.native === null) return [];
    const assets = [{
      key: "native",
      symbol: nativeCoin.symbol,
      name: nativeCoin.name,
      decimals: nativeCoin.decimals,
      balance: source.native,
      logoUrl: nativeCoin.logoUrl,
    }, ...source.tokens.map((token) => ({
      key: token.contractAddress.toLowerCase(),
      symbol: token.symbol,
      name: token.name,
      decimals: token.decimals,
      balance: token.balance,
      logoUrl: coins.find((coin) => coin.contractAddress?.toLowerCase() === token.contractAddress.toLowerCase())?.logoUrl,
    }))];
    return assets.filter((asset, index, all) => all.findIndex((candidate) => candidate.key === asset.key) === index);
  }, [balances, coins, nativeCoin]);

  return (
    <div className="container mx-auto max-w-5xl px-4 py-10">
      <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-7">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <Link to="/" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-primary mb-5">
              <ArrowLeft className="w-4 h-4" /> Back
            </Link>
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-primary/10"><Wallet className="w-6 h-6 text-primary" /></div>
              <div>
                <h1 className="text-3xl font-bold">My Wallet</h1>
                <p className="text-sm text-muted-foreground mt-1">Sign in with your wallet to open your dashboard, then use its wallet actions to view and send assets.</p>
              </div>
            </div>
          </div>
          <div className="flex gap-2">
            <Button asChild variant="outline" size="sm" className="gap-1.5">
              <Link to="/swap"><ArrowLeftRight className="w-4 h-4" /> Swap</Link>
            </Button>
            {address && <Button variant="outline" size="sm" onClick={() => setShowReceive(true)} className="gap-1.5"><ArrowDownToLine className="w-4 h-4" /> Receive</Button>}
            {address && <Button size="sm" onClick={() => setShowSend(true)} className="gap-1.5"><ArrowUpFromLine className="w-4 h-4" /> Send</Button>}
            {isEmbedded ? (
              <Button asChild className="gap-1.5">
                <a href={window.location.href} target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="w-4 h-4" /> Open to sign in
                </a>
              </Button>
            ) : (
              <Button onClick={connect} disabled={connecting} className="gap-1.5">
                {connecting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wallet className="w-4 h-4" />}
                {connecting ? "Signing in…" : "Sign in & open dashboard"}
              </Button>
            )}
          </div>
        </div>

        <MainnetPriceChart />

        {address && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary/5 px-4 py-3">
            <span className="font-mono text-sm break-all">{address}</span>
            <Button variant="ghost" size="sm" onClick={() => copy(address, "Wallet address")} className="gap-1.5"><Copy className="w-3.5 h-3.5" /> Copy</Button>
          </div>
        )}

        {address && (
          <section className="rounded-2xl border border-border bg-card p-5">
            <div className="mb-4">
              <h2 className="text-base font-semibold">Add coins to your wallet</h2>
              <p className="mt-1 text-xs text-muted-foreground">
                Wallet actions target {network.name}. If automatic network setup is unavailable, use the manual details below.
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {walletImportAssets.map((asset) => (
                <div key={asset.key} className="flex items-center gap-3 rounded-xl border border-border bg-secondary/20 p-3">
                  {asset.logoUrl ? (
                    <img src={asset.logoUrl} alt="" className="h-9 w-9 rounded-full bg-secondary object-cover" />
                  ) : (
                    <div className="flex h-9 w-9 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary">{asset.symbol.slice(0, 2)}</div>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{asset.name}</p>
                    <p className="text-xs text-muted-foreground">{asset.symbol}{asset.isNative ? " · Native coin" : ` · ${asset.decimals} decimals`}</p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={Boolean(addingAsset)}
                    onClick={() => void addAsset(asset)}
                    className="shrink-0 gap-1.5"
                  >
                    {addingAsset === asset.key ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wallet className="h-3.5 w-3.5" />}
                    {addingAsset === asset.key ? "Adding…" : asset.isNative ? "Add network" : "Add to wallet"}
                  </Button>
                </div>
              ))}
            </div>
          </section>
        )}

        {address && networkType === "testnet" && (
          <details className="rounded-2xl border border-border bg-card p-5">
            <summary className="cursor-pointer text-sm font-semibold">Manual Private Testnet setup</summary>
            <p className="mt-2 text-xs text-muted-foreground">
              Use these values if your wallet cannot add the network automatically. This local chain is isolated and its test funds have no real-world value.
            </p>
            <div className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
              <div className="rounded-lg bg-secondary/30 p-3">
                <p className="text-xs text-muted-foreground">Network name</p>
                <p className="mt-1 font-medium">GYDS Private Testnet</p>
              </div>
              <div className="rounded-lg bg-secondary/30 p-3">
                <p className="text-xs text-muted-foreground">Chain ID</p>
                <p className="mt-1 font-mono">{NETWORK_CHAIN_IDS.testnet}</p>
              </div>
              <div className="rounded-lg bg-secondary/30 p-3 sm:col-span-2">
                <p className="text-xs text-muted-foreground">RPC URL</p>
                <p className="mt-1 break-all font-mono text-xs">{testnetRpcUrl}</p>
              </div>
              <div className="rounded-lg bg-secondary/30 p-3">
                <p className="text-xs text-muted-foreground">Currency</p>
                <p className="mt-1 font-medium">{testnetNativeCoin.symbol} · {testnetNativeCoin.decimals} decimals</p>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => void copy(testnetRpcUrl, "Testnet RPC URL")} className="gap-1.5">
                <Copy className="h-3.5 w-3.5" /> Copy RPC URL
              </Button>
              <Button variant="outline" size="sm" onClick={() => void copyTestnetSetup()} className="gap-1.5">
                <Copy className="h-3.5 w-3.5" /> Copy all settings
              </Button>
            </div>
          </details>
        )}

        {!address ? (
          <div className="rounded-2xl border border-border bg-card py-20 text-center">
            <Wallet className="mx-auto h-12 w-12 text-primary/50" />
            <h2 className="mt-4 text-xl font-semibold">Connect your wallet</h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">Sign in with a compatible browser wallet to open your personal dashboard. Wallet extensions require a full browser tab.</p>
            {isEmbedded ? (
              <Button asChild className="mt-6 gap-2">
                <a href={window.location.href} target="_blank" rel="noopener noreferrer"><ExternalLink className="h-4 w-4" /> Open to sign in</a>
              </Button>
            ) : (
              <Button onClick={connect} disabled={connecting} className="mt-6 gap-2">
                {connecting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wallet className="h-4 w-4" />}
                {connecting ? "Signing in…" : "Sign in & open dashboard"}
              </Button>
            )}
          </div>
        ) : (
          <>
            {networkType === "testnet" && (
              <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-amber-500/30 bg-amber-500/5 p-5">
                <div className="flex items-start gap-3">
                  <Coins className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" />
                  <div>
                    <h2 className="text-sm font-semibold">Testnet daily faucet</h2>
                    <p className="mt-1 max-w-xl text-xs text-muted-foreground">
                      Claim {faucetNativeAmount} native TGYDS for gas once per wallet every 24 hours. After the Testnet TGYD token is deployed and configured, claims include the contract-defined TGYD amount.
                      These are isolated Testnet assets with no real-world value.
                    </p>
                  </div>
                </div>
                <Button onClick={() => void requestTestnetFunds()} disabled={requestingTestFunds} className="gap-2">
                  {requestingTestFunds ? <Loader2 className="h-4 w-4 animate-spin" /> : <Coins className="h-4 w-4" />}
                  {requestingTestFunds ? "Claiming…" : "Get testnet funds"}
                </Button>
              </section>
            )}
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-semibold">Balances</h2>
                <p className="text-xs text-muted-foreground">{balances.length} active network node{balances.length === 1 ? "" : "s"} configured</p>
              </div>
              <Button variant="ghost" size="sm" onClick={loadBalances} disabled={loading} className="gap-1.5"><RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh</Button>
            </div>
            {error && <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">{error}</div>}
            {portfolio.length > 0 && (
              <section className="rounded-2xl border border-primary/30 bg-primary/5 p-5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2 className="text-base font-semibold">Combined portfolio</h2>
                    <p className="mt-1 text-xs text-muted-foreground">Every configured asset in this wallet, shown in its own token unit.</p>
                  </div>
                  <span className="rounded-full bg-primary/10 px-2 py-1 text-[11px] text-primary">{portfolio.length} asset{portfolio.length === 1 ? "" : "s"}</span>
                </div>
                <div className="mt-4 grid gap-2 md:grid-cols-2">
                  {portfolio.map((asset) => (
                    <BalanceCard key={asset.key} symbol={asset.symbol} name={asset.name} logoUrl={asset.logoUrl} value={formatBalance(asset.balance, asset.decimals)} decimals={asset.decimals} />
                  ))}
                </div>
                <p className="mt-3 text-[11px] text-muted-foreground">Different tokens are not added into one numeric figure because their units differ. Duplicate RPC nodes are not double-counted.</p>
              </section>
            )}
            <div className="space-y-5">
              {balances.map(({ node, native, tokens, error: nodeError }) => {
                const stableAddress = stableCoin?.contractAddress
                  || registeredTokens.find((token) => token.symbol?.toUpperCase() === stableCoin?.symbol.toUpperCase())?.address
                  || (networkType === "mainnet" && stableCoin?.symbol.toUpperCase() === "GYD" ? GYD_TOKEN.address : null);
                const stableToken = stableAddress
                  ? tokens.find((token) => token.contractAddress.toLowerCase() === stableAddress.toLowerCase())
                  : undefined;
                return (
                  <section key={node.id || node.name} className="rounded-2xl border border-border bg-card overflow-hidden">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-secondary/30 px-5 py-3">
                      <div><h3 className="text-sm font-semibold">{node.name}</h3><p className="text-xs text-muted-foreground">Managed network connection</p></div>
                      <span className={`rounded-full px-2 py-1 text-[11px] ${nodeError ? "bg-destructive/10 text-destructive" : "bg-primary/10 text-primary"}`}>{nodeError ? "Offline" : node.type}</span>
                    </div>
                    {nodeError ? <p className="px-5 py-8 text-sm text-destructive">{nodeError}</p> : (
                      <div className="grid gap-3 p-4 md:grid-cols-2">
                        <BalanceCard symbol={nativeCoin.symbol} name={nativeCoin.name} logoUrl={nativeCoin.logoUrl} value={native === null ? "—" : formatBalance(native, nativeCoin.decimals)} decimals={nativeCoin.decimals} />
                        {stableCoin && <BalanceCard symbol={stableCoin.symbol} name={stableCoin.name} logoUrl={stableCoin.logoUrl} value={stableToken ? formatBalance(stableToken.balance, stableToken.decimals) : "Not configured"} decimals={stableCoin.decimals} />}
                        {tokens.filter((token) => !stableAddress || token.contractAddress.toLowerCase() !== stableAddress.toLowerCase()).map((token) => (
                          <BalanceCard key={token.contractAddress} symbol={token.symbol} name={token.name} value={formatBalance(token.balance, token.decimals)} decimals={token.decimals} />
                        ))}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
            <p className="text-xs text-muted-foreground">Balance reads use the secure GYDS network service. Transactions are submitted only through the wallet you approve.</p>
          </>
        )}
      </motion.div>

      {showReceive && address && (
        <Modal title="Receive assets" onClose={() => setShowReceive(false)}>
          <div className="flex flex-col items-center gap-4">
            <img src={qrUrl(address)} alt="QR code for wallet address" className="h-52 w-52 rounded-xl border border-border bg-white p-2" />
            <p className="text-center text-xs text-muted-foreground">Scan this address with a compatible wallet.</p>
            <div className="flex w-full items-center gap-2 rounded-lg border border-border bg-secondary/40 p-3"><span className="min-w-0 flex-1 break-all font-mono text-xs">{address}</span><Button variant="ghost" size="sm" onClick={() => copy(address, "Wallet address")}><Copy className="h-4 w-4" /></Button></div>
          </div>
        </Modal>
      )}

      {showSend && (
        <Modal title="Send assets" onClose={() => setShowSend(false)}>
          <form onSubmit={send} className="space-y-4">
            <div className="grid grid-cols-2 gap-2">
              {sendOptions.map((asset) => <button type="button" key={asset} onClick={() => setSendAsset(asset)} className={`rounded-lg border px-3 py-2 text-sm font-medium ${sendAsset === asset ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground"}`}>{asset}</button>)}
            </div>
            <div><label className="mb-1.5 block text-xs text-muted-foreground">Recipient address</label><Input value={sendTo} onChange={(event) => setSendTo(event.target.value)} placeholder="0x..." className="font-mono text-xs" /></div>
            <div><label className="mb-1.5 block text-xs text-muted-foreground">Amount ({sendAsset})</label><Input type="number" min="0" step="any" value={sendAmount} onChange={(event) => setSendAmount(event.target.value)} placeholder="0.00" /></div>
            <p className="text-xs text-muted-foreground">Review the recipient and network in your wallet before approving. This action cannot be undone.</p>
            <Button type="submit" disabled={sending} className="w-full gap-2">{sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} {sending ? "Sending…" : `Send ${sendAsset}`}</Button>
          </form>
        </Modal>
      )}
    </div>
  );
}

function BalanceCard({ symbol, name, logoUrl, value, decimals }: { symbol: string; name: string; logoUrl?: string | null; value: string; decimals: number }) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-border bg-secondary/20 p-4">
      {logoUrl ? <img src={logoUrl} alt="" className="h-9 w-9 rounded-full bg-secondary object-cover" /> : <div className="flex h-9 w-9 items-center justify-center rounded-full bg-primary/10 text-xs font-bold text-primary">{symbol.slice(0, 2)}</div>}
      <div className="min-w-0 flex-1"><p className="text-sm font-medium">{name} <span className="text-xs text-muted-foreground">({symbol})</span></p><p className="text-xs text-muted-foreground">{decimals} decimals</p></div>
      <p className="text-right font-mono text-sm font-semibold">{value} <span className="text-xs text-muted-foreground">{symbol}</span></p>
    </div>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="w-full max-w-md rounded-2xl border border-border bg-card p-5 shadow-2xl">
        <div className="mb-5 flex items-center justify-between"><h2 className="text-lg font-semibold">{title}</h2><Button variant="ghost" size="sm" onClick={onClose}><X className="h-4 w-4" /></Button></div>
        {children}
      </div>
    </div>
  );
}
