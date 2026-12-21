import { useEffect, useMemo, useState } from "react";
import useSWR from "swr";
import { BrowserProvider, Contract, Interface, JsonRpcProvider, formatUnits, isAddress, parseUnits, type InterfaceAbi } from "ethers";
import { AlertTriangle, ArrowDownUp, Loader2, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fetchMainnetDexConfig } from "@/lib/dexSettingsApi";
import { fetchWalletRpcSettings, proxyRpcUrl } from "@/lib/networkApi";
import { getNativeCoinForNetwork } from "@/lib/coins";
import { getEthereumProvider, getRpcUrls, getWalletError, GYD_TOKEN, switchToGydsNetwork } from "@/lib/wallet";
import { NETWORK_CHAIN_IDS } from "@/lib/networkConfig";
import { findBestSwapRoute } from "@/lib/mainnetSwapRouting";
import { toast } from "sonner";

const ERC20_ABI = [
  "function allowance(address owner,address spender) view returns (uint256)",
  "function approve(address spender,uint256 amount) returns (bool)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
];
const MAX_CUSTOM_SWAP_TOKENS = 20;
const MAINNET_ROUTER_SIGNATURES = [
  "getAmountsOut(uint256,address[])",
  "swapExactETHForTokens(uint256,address[],address,uint256)",
  "swapExactTokensForETH(uint256,uint256,address[],address,uint256)",
  "swapExactTokensForTokens(uint256,uint256,address[],address,uint256)",
];

type MainnetToken = { address: string; symbol: string; decimals: number; isNative?: boolean };

function displayAmount(amount: bigint, decimals: number) {
  const [whole, fraction = ""] = formatUnits(amount, decimals).split(".");
  const trimmed = fraction.slice(0, 6).replace(/0+$/, "");
  return `${BigInt(whole).toLocaleString()}${trimmed ? `.${trimmed}` : ""}`;
}

function shortAddress(address: string) {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export default function MainnetSwap() {
  const { data: config, error: configError, isLoading } = useSWR("mainnet-dex-config", fetchMainnetDexConfig);
  const { data: rpcSettings } = useSWR("mainnet-wallet-rpc", () => fetchWalletRpcSettings("mainnet"));
  const [account, setAccount] = useState("");
  const [fromAddress, setFromAddress] = useState("NATIVE");
  const [toAddress, setToAddress] = useState("");
  const [amount, setAmount] = useState("");
  const [quotedAmount, setQuotedAmount] = useState("");
  const [customTokens, setCustomTokens] = useState<MainnetToken[]>([]);
  const [tokenAddressInput, setTokenAddressInput] = useState("");
  const [addingToken, setAddingToken] = useState(false);
  const [swapping, setSwapping] = useState(false);

  useEffect(() => {
    const timeout = window.setTimeout(() => setQuotedAmount(amount), 400);
    return () => window.clearTimeout(timeout);
  }, [amount]);

  const tokens = useMemo<MainnetToken[]>(() => {
    const native = getNativeCoinForNetwork("mainnet");
    const configuredGyd = isAddress(GYD_TOKEN.address)
      ? [{ address: GYD_TOKEN.address, symbol: GYD_TOKEN.symbol, decimals: GYD_TOKEN.decimals }]
      : [];
    const available = [...(config?.tokens ?? []), ...configuredGyd, ...customTokens];
    const seen = new Set<string>();
    const eligible = available.filter((token) => {
      const key = token.address.toLowerCase();
      if (!isAddress(token.address) || key === config?.wrappedNativeAddress.toLowerCase() || seen.has(key)) return false;
      if (!Number.isInteger(token.decimals) || token.decimals < 0 || token.decimals > 36) return false;
      seen.add(key);
      return true;
    });

    return [
      { address: "NATIVE", symbol: native.symbol, decimals: native.decimals, isNative: true },
      ...eligible.map((token) => ({ ...token })),
    ];
  }, [config?.tokens, config?.wrappedNativeAddress, customTokens]);
  const fromToken = tokens.find((token) => token.address === fromAddress);
  const toToken = tokens.find((token) => token.address === toAddress);
  const routeCandidates = tokens.filter((token) => !token.isNative).map((token) => token.address).join(",");
  const quoteKey = config?.enabled && fromToken && toToken && quotedAmount.trim()
    ? ["mainnet-swap-quote", config.routerAddress, fromToken.address, toToken.address, quotedAmount, routeCandidates]
    : null;
  const { data: quote, error: quoteError, isLoading: quoteLoading } = useSWR(quoteKey, async () => {
    if (!config || !fromToken || !toToken || !rpcSettings) return null;
    const amountIn = parseUnits(quotedAmount.trim(), fromToken.decimals);
    if (amountIn <= 0n) return null;
    if (!isAddress(config.wrappedNativeAddress)) throw new Error("Configure a valid wrapped-native address before quoting swaps.");
    const input = fromToken.isNative ? config.wrappedNativeAddress : fromToken.address;
    const output = toToken.isNative ? config.wrappedNativeAddress : toToken.address;
    if (input.toLowerCase() === output.toLowerCase()) throw new Error("Choose two different assets.");
    const provider = new JsonRpcProvider(proxyRpcUrl(undefined, "mainnet"), undefined, { batchMaxCount: 1 });
    const network = await provider.getNetwork();
    if (network.chainId !== BigInt(NETWORK_CHAIN_IDS.mainnet)) throw new Error("The selected RPC is not GYDS Mainnet.");
    const routerCode = await provider.getCode(config.routerAddress);
    if (routerCode === "0x") throw new Error("No router contract is deployed at the configured address on Mainnet.");
    const routerInterface = new Interface(config.routerAbi as InterfaceAbi);
    for (const signature of MAINNET_ROUTER_SIGNATURES) {
      if (!routerInterface.getFunction(signature)) throw new Error(`Configured ABI is missing ${signature}.`);
    }
    const router = new Contract(config.routerAddress, routerInterface, provider);
    const route = await findBestSwapRoute(
      (amount, path) => router.getAmountsOut(amount, path) as Promise<readonly unknown[]>,
      amountIn,
      input,
      output,
      [config.wrappedNativeAddress, ...tokens.filter((token) => !token.isNative).map((token) => token.address)],
    );
    const code = await Promise.all(route.path.map((address) => provider.getCode(address)));
    if (code.some((bytecode) => bytecode === "0x")) throw new Error("A token contract in the selected route is not deployed on Mainnet.");
    const routeSymbols = route.path.map((address, index) => {
      if (index === 0) return fromToken.symbol;
      if (index === route.path.length - 1) return toToken.symbol;
      const intermediary = tokens.find((token) => !token.isNative && token.address.toLowerCase() === address.toLowerCase());
      if (intermediary) return intermediary.symbol;
      return `Wrapped ${getNativeCoinForNetwork("mainnet").symbol}`;
    });
    return {
      amountOut: route.amountOut,
      amountIn,
      decimals: toToken.decimals,
      symbol: toToken.symbol,
      path: route.path,
      routeSymbols,
      fromAddress: fromToken.address,
      toAddress: toToken.address,
    };
  }, { revalidateOnFocus: false, dedupingInterval: 12000 });

  const quoteIsCurrent = useMemo(() => {
    if (!quote || !fromToken || !toToken || !amount.trim()) return false;
    try {
      return quote.amountIn === parseUnits(amount.trim(), fromToken.decimals)
        && quote.fromAddress === fromToken.address
        && quote.toAddress === toToken.address;
    } catch {
      return false;
    }
  }, [amount, fromToken, toToken, quote]);

  const connectWallet = async () => {
    const provider = getEthereumProvider();
    if (!provider) {
      toast.error("No compatible EVM wallet found.");
      return;
    }
    try {
      const accounts = await provider.request({ method: "eth_requestAccounts" });
      const address = Array.isArray(accounts) ? accounts[0] : "";
      if (typeof address !== "string" || !isAddress(address)) throw new Error("Wallet did not return a valid account.");
      await switchToGydsNetwork(provider, getRpcUrls(proxyRpcUrl(undefined, "mainnet")), "mainnet");
      setAccount(address);
      toast.success("Wallet connected to GYDS Mainnet");
    } catch (error) {
      toast.error("Could not connect wallet", { description: getWalletError(error) });
    }
  };

  const addCustomToken = async () => {
    const address = tokenAddressInput.trim();
    if (!isAddress(address)) {
      toast.error("Enter a valid ERC-20 contract address.");
      return;
    }
    if (customTokens.length >= MAX_CUSTOM_SWAP_TOKENS) {
      toast.error(`You can add up to ${MAX_CUSTOM_SWAP_TOKENS} temporary tokens per session.`);
      return;
    }
    if (tokens.some((token) => !token.isNative && token.address.toLowerCase() === address.toLowerCase())) {
      toast.error("That token is already available in the selector.");
      return;
    }
    if (!rpcSettings) {
      toast.error("Mainnet RPC settings are unavailable.");
      return;
    }

    setAddingToken(true);
    try {
      const provider = new JsonRpcProvider(proxyRpcUrl(undefined, "mainnet"), undefined, { batchMaxCount: 1 });
      const network = await provider.getNetwork();
      if (network.chainId !== BigInt(NETWORK_CHAIN_IDS.mainnet)) throw new Error("The selected RPC is not GYDS Mainnet.");
      if ((await provider.getCode(address)) === "0x") throw new Error("No contract is deployed at that address on Mainnet.");
      const tokenContract = new Contract(address, ERC20_ABI, provider);
      const [symbolValue, decimalsValue] = await Promise.all([tokenContract.symbol(), tokenContract.decimals()]);
      const symbol = String(symbolValue).trim();
      const decimals = Number(decimalsValue);
      if (!/^[A-Za-z0-9._-]{1,20}$/.test(symbol)) throw new Error("The token returned an unsupported symbol.");
      if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) throw new Error("The token returned unsupported decimal precision.");

      setCustomTokens((current) => [...current, { address, symbol, decimals }]);
      setTokenAddressInput("");
      toast.success(`${symbol} added for this session`, { description: "Token metadata was read without sending a transaction." });
    } catch (error) {
      toast.error("Could not add token", { description: getWalletError(error) });
    } finally {
      setAddingToken(false);
    }
  };

  const executeSwap = async () => {
    if (!config?.enabled || !fromToken || !toToken || !account || !rpcSettings) {
      toast.error("Mainnet swaps are not fully configured.");
      return;
    }
    let amountIn: bigint;
    try { amountIn = parseUnits(amount.trim(), fromToken.decimals); }
    catch { toast.error(`Enter a valid ${fromToken.symbol} amount.`); return; }
    if (amountIn <= 0n) { toast.error("Swap amount must be greater than zero."); return; }
    if (!quoteIsCurrent || !quote || quote.amountIn !== amountIn) { toast.error("Wait for a fresh quote before swapping."); return; }

    setSwapping(true);
    try {
      const injected = getEthereumProvider();
      if (!injected) throw new Error("Connect an EVM wallet first.");
      await switchToGydsNetwork(injected, getRpcUrls(rpcSettings.rpcUrls[0], rpcSettings.rpcUrls[1]), "mainnet");
      const provider = new BrowserProvider(injected);
      const signer = await provider.getSigner();
      if ((await signer.getAddress()).toLowerCase() !== account.toLowerCase()) throw new Error("The active wallet account changed. Reconnect your wallet.");
      if ((await provider.getNetwork()).chainId !== BigInt(NETWORK_CHAIN_IDS.mainnet)) throw new Error("Switch to GYDS Mainnet before signing.");
      const routerCode = await provider.getCode(config.routerAddress);
      if (routerCode === "0x") throw new Error("No router contract is deployed at the configured Mainnet address.");
      const input = fromToken.isNative ? config.wrappedNativeAddress : fromToken.address;
      const output = toToken.isNative ? config.wrappedNativeAddress : toToken.address;
      if (!quote.path?.length || quote.path[0].toLowerCase() !== input.toLowerCase() || quote.path[quote.path.length - 1].toLowerCase() !== output.toLowerCase()) {
        throw new Error("The selected route no longer matches these tokens. Wait for a fresh quote.");
      }
      for (const tokenAddress of quote.path) {
        if ((await provider.getCode(tokenAddress)) === "0x") throw new Error("A token contract in the selected route is not deployed on Mainnet.");
      }
      const routerInterface = new Interface(config.routerAbi as InterfaceAbi);
      for (const signature of MAINNET_ROUTER_SIGNATURES) {
        if (!routerInterface.getFunction(signature)) throw new Error(`Configured ABI is missing ${signature}.`);
      }
      const router = new Contract(config.routerAddress, routerInterface, signer);
      const quoted = await router.getAmountsOut(amountIn, quote.path);
      const amountOut = BigInt(quoted[quoted.length - 1]);
      if (amountOut <= 0n) throw new Error("The router returned an empty quote.");
      const minAmountOut = amountOut * 9950n / 10000n;
      const deadline = BigInt(Math.floor(Date.now() / 1000) + 20 * 60);
      const quoteText = displayAmount(amountOut, toToken.decimals);
      const routeText = quote.routeSymbols.join(" → ");
      const fromContract = fromToken.isNative ? "native GYDS" : fromToken.address;
      const toContract = toToken.isNative ? "native GYDS" : toToken.address;
      if (!window.confirm(`Swap ${displayAmount(amountIn, fromToken.decimals)} ${fromToken.symbol} for about ${quoteText} ${toToken.symbol}? Route: ${routeText}. Minimum after 0.5% slippage: ${displayAmount(minAmountOut, toToken.decimals)} ${toToken.symbol}. Token contracts: ${fromContract} → ${toContract}. Your wallet will separately ask you to confirm any ERC-20 approval and the swap transaction.`)) return;

      let transaction;
      if (fromToken.isNative) {
        transaction = await router.swapExactETHForTokens(minAmountOut, quote.path, account, deadline, { value: amountIn });
      } else {
        const token = new Contract(fromToken.address, ERC20_ABI, signer);
        const allowance = BigInt(await token.allowance(account, config.routerAddress));
        if (allowance < amountIn) {
          const approval = await token.approve(config.routerAddress, amountIn);
          toast.info("Confirm token approval in your wallet", { description: approval.hash });
          await approval.wait();
        }
        if (toToken.isNative) {
          transaction = await router.swapExactTokensForETH(amountIn, minAmountOut, quote.path, account, deadline);
        } else {
          transaction = await router.swapExactTokensForTokens(amountIn, minAmountOut, quote.path, account, deadline);
        }
      }
      toast.info("Mainnet swap submitted", { description: transaction.hash });
      await transaction.wait();
      toast.success("Mainnet swap confirmed", { description: transaction.hash });
      setAmount("");
    } catch (error) {
      toast.error("Mainnet swap failed", { description: getWalletError(error) });
    } finally {
      setSwapping(false);
    }
  };

  if (isLoading) return <main className="container mx-auto max-w-3xl px-4 py-8"><p className="text-sm text-muted-foreground">Loading Mainnet swap settings…</p></main>;
  if (configError || !config?.enabled) {
    return (
      <main className="container mx-auto max-w-4xl space-y-5 px-4 py-8">
        <header><h1 className="text-3xl font-bold">GYDS Mainnet Swap</h1><p className="mt-1 text-sm text-muted-foreground">Mainnet swaps are controlled by the admin dashboard.</p></header>
        <section role="status" className="flex gap-3 rounded-xl border border-border bg-card p-5">
          <AlertTriangle className="mt-0.5 size-5 shrink-0 text-amber-600" />
          <div><h2 className="font-semibold">Mainnet swaps are not enabled</h2><p className="mt-2 text-sm text-muted-foreground">An admin must configure a V2-compatible router ABI, wrapped-native address, and supported Mainnet tokens in Admin Dashboard → DEX / GYD. The default state is disabled.</p></div>
        </section>
      </main>
    );
  }

  return (
    <main className="container mx-auto max-w-4xl space-y-6 px-4 py-8">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div><h1 className="text-3xl font-bold">GYDS Mainnet Swap</h1><p className="mt-1 text-sm text-muted-foreground">V2-compatible router · chain 198282 · every approval and swap requires separate wallet confirmation.</p></div>
        <Button onClick={() => void connectWallet()} className="gap-2"><Wallet className="size-4" />{account ? `${account.slice(0, 6)}…${account.slice(-4)}` : "Connect wallet"}</Button>
      </header>
      <div role="note" className="flex gap-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-sm"><AlertTriangle className="mt-0.5 size-5 shrink-0 text-amber-600" /><p className="text-muted-foreground">Confirm the router and token addresses independently before trading. Every approval and swap requires wallet confirmation. This app performs chain and bytecode checks, but does not audit or certify contracts.</p></div>
      <section className="rounded-2xl border border-border bg-card p-5 sm:p-6">
        <div className="mb-5 flex items-center gap-2"><ArrowDownUp className="size-5 text-primary" /><h2 className="font-semibold">Swap tokens</h2></div>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-2 text-sm"><span>You pay</span><Input inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="0.0" /><select aria-label="Token to sell" value={fromAddress} onChange={(event) => setFromAddress(event.target.value)} className="h-10 rounded-md border border-input bg-background px-3"><option value="NATIVE">{tokens[0]?.symbol} (native)</option>{tokens.slice(1).map((token) => <option key={token.address} value={token.address}>{token.symbol} ({shortAddress(token.address)})</option>)}</select></label>
          <label className="flex flex-col gap-2 text-sm"><span>You receive</span><Input readOnly value={quoteIsCurrent && quote ? displayAmount(quote.amountOut, quote.decimals) : ""} placeholder={quoteLoading || amount !== quotedAmount ? "Getting quote…" : "Quote"} /><select aria-label="Token to buy" value={toAddress} onChange={(event) => setToAddress(event.target.value)} className="h-10 rounded-md border border-input bg-background px-3"><option value="">Select token</option><option value="NATIVE">{tokens[0]?.symbol} (native)</option>{tokens.slice(1).map((token) => <option key={token.address} value={token.address}>{token.symbol} ({shortAddress(token.address)})</option>)}</select></label>
        </div>
        {quoteError && <p role="alert" className="mt-3 text-sm text-destructive">{quoteError.message}</p>}
        {quoteIsCurrent && quote && <p className="mt-3 text-xs text-muted-foreground">Estimated output: {displayAmount(quote.amountOut, quote.decimals)} {quote.symbol}. Route: {quote.routeSymbols.join(" → ")}. Minimum received uses 0.5% slippage tolerance.</p>}
        <Button onClick={() => void executeSwap()} disabled={swapping || quoteLoading || !quoteIsCurrent || !account || !toToken} className="mt-5 w-full gap-2">{swapping ? <Loader2 className="size-4 animate-spin" /> : <ArrowDownUp className="size-4" />}{swapping ? "Confirming transaction…" : "Swap on Mainnet"}</Button>
        <p className="mt-3 text-xs text-muted-foreground">Your wallet will prompt separately for any ERC-20 approval and for the swap itself. Nothing is signed or submitted without wallet confirmation.</p>
        <div className="mt-5 space-y-3 border-t border-border pt-5">
          <div><h3 className="text-sm font-medium">Add another ERC-20 token</h3><p className="mt-1 text-sm text-muted-foreground">Enter a Mainnet contract address to read its symbol and decimals, then check for a direct or two-pool route.</p></div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input aria-label="ERC-20 token contract address" value={tokenAddressInput} onChange={(event) => setTokenAddressInput(event.target.value)} placeholder="0x token contract address" autoComplete="off" />
            <Button type="button" variant="outline" onClick={() => void addCustomToken()} disabled={addingToken || !tokenAddressInput.trim()} className="shrink-0">{addingToken ? <Loader2 className="size-4 animate-spin" /> : "Check token"}</Button>
          </div>
          <p className="text-xs text-muted-foreground">Adding a token only reads on-chain metadata; it never sends a transaction. Verify the token contract and pool independently.</p>
        </div>
        <p className="mt-4 break-all text-xs text-muted-foreground">Router: {config.routerAddress}</p>
      </section>
    </main>
  );
}
