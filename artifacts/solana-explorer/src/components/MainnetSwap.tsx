import { useMemo, useState } from "react";
import useSWR from "swr";
import { BrowserProvider, Contract, Interface, JsonRpcProvider, formatUnits, isAddress, parseUnits, type InterfaceAbi } from "ethers";
import { AlertTriangle, ArrowDownUp, Loader2, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fetchMainnetDexConfig } from "@/lib/dexSettingsApi";
import { fetchWalletRpcSettings, proxyRpcUrl } from "@/lib/networkApi";
import { getNativeCoinForNetwork } from "@/lib/coins";
import { getEthereumProvider, getRpcUrls, getWalletError, switchToGydsNetwork } from "@/lib/wallet";
import { NETWORK_CHAIN_IDS } from "@/lib/networkConfig";
import { toast } from "sonner";

const ERC20_ABI = [
  "function allowance(address owner,address spender) view returns (uint256)",
  "function approve(address spender,uint256 amount) returns (bool)",
];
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

export default function MainnetSwap() {
  const { data: config, error: configError, isLoading } = useSWR("mainnet-dex-config", fetchMainnetDexConfig);
  const { data: rpcSettings } = useSWR("mainnet-wallet-rpc", () => fetchWalletRpcSettings("mainnet"));
  const [account, setAccount] = useState("");
  const [fromAddress, setFromAddress] = useState("NATIVE");
  const [toAddress, setToAddress] = useState("");
  const [amount, setAmount] = useState("");
  const [swapping, setSwapping] = useState(false);

  const tokens = useMemo<MainnetToken[]>(() => {
    const native = getNativeCoinForNetwork("mainnet");
    return [
      { address: "NATIVE", symbol: native.symbol, decimals: native.decimals, isNative: true },
      ...(config?.tokens ?? []).map((token) => ({ ...token })),
    ];
  }, [config?.tokens]);
  const fromToken = tokens.find((token) => token.address === fromAddress);
  const toToken = tokens.find((token) => token.address === toAddress);

  const quoteKey = config?.enabled && fromToken && toToken && amount.trim()
    ? ["mainnet-swap-quote", config.routerAddress, fromToken.address, toToken.address, amount]
    : null;
  const { data: quote, error: quoteError, isLoading: quoteLoading } = useSWR(quoteKey, async () => {
    if (!config || !fromToken || !toToken || !rpcSettings) return null;
    const amountIn = parseUnits(amount.trim(), fromToken.decimals);
    if (amountIn <= 0n) return null;
    const input = fromToken.isNative ? config.wrappedNativeAddress : fromToken.address;
    const output = toToken.isNative ? config.wrappedNativeAddress : toToken.address;
    if (input.toLowerCase() === output.toLowerCase()) throw new Error("Choose two different assets.");
    const provider = new JsonRpcProvider(rpcSettings.rpcUrls[0]);
    const network = await provider.getNetwork();
    if (network.chainId !== BigInt(NETWORK_CHAIN_IDS.mainnet)) throw new Error("The selected RPC is not GYDS Mainnet.");
    const [routerCode, inputCode, outputCode] = await Promise.all([
      provider.getCode(config.routerAddress),
      provider.getCode(input),
      provider.getCode(output),
    ]);
    if (routerCode === "0x") throw new Error("No router contract is deployed at the configured address on Mainnet.");
    if (inputCode === "0x" || outputCode === "0x") throw new Error("A configured token contract is not deployed on Mainnet.");
    const routerInterface = new Interface(config.routerAbi as InterfaceAbi);
    for (const signature of MAINNET_ROUTER_SIGNATURES) {
      if (!routerInterface.getFunction(signature)) throw new Error(`Configured ABI is missing ${signature}.`);
    }
    const router = new Contract(config.routerAddress, routerInterface, provider);
    const amounts = await router.getAmountsOut(amountIn, [input, output]);
    return { amountOut: BigInt(amounts[1]), amountIn, decimals: toToken.decimals, symbol: toToken.symbol };
  }, { revalidateOnFocus: false, dedupingInterval: 12000 });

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

  const executeSwap = async () => {
    if (!config?.enabled || !fromToken || !toToken || !account || !rpcSettings) {
      toast.error("Mainnet swaps are not fully configured.");
      return;
    }
    let amountIn: bigint;
    try { amountIn = parseUnits(amount.trim(), fromToken.decimals); }
    catch { toast.error(`Enter a valid ${fromToken.symbol} amount.`); return; }
    if (amountIn <= 0n) { toast.error("Swap amount must be greater than zero."); return; }
    if (!quote || quote.amountIn !== amountIn) { toast.error("Wait for a fresh quote before swapping."); return; }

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
      for (const tokenAddress of [input, output]) {
        if ((await provider.getCode(tokenAddress)) === "0x") throw new Error("A token contract is not deployed at the configured Mainnet address.");
      }
      const routerInterface = new Interface(config.routerAbi as InterfaceAbi);
      for (const signature of MAINNET_ROUTER_SIGNATURES) {
        if (!routerInterface.getFunction(signature)) throw new Error(`Configured ABI is missing ${signature}.`);
      }
      const router = new Contract(config.routerAddress, routerInterface, signer);
      const quoted = await router.getAmountsOut(amountIn, [input, output]);
      const amountOut = BigInt(quoted[1]);
      if (amountOut <= 0n) throw new Error("The router returned an empty quote.");
      const minAmountOut = amountOut * 9950n / 10000n;
      const deadline = BigInt(Math.floor(Date.now() / 1000) + 20 * 60);
      const quoteText = displayAmount(amountOut, toToken.decimals);
      if (!window.confirm(`Swap ${displayAmount(amountIn, fromToken.decimals)} ${fromToken.symbol} for about ${quoteText} ${toToken.symbol}? Minimum after 0.5% slippage: ${displayAmount(minAmountOut, toToken.decimals)} ${toToken.symbol}. Verify the router and token addresses before approving.`)) return;

      let transaction;
      if (fromToken.isNative) {
        transaction = await router.swapExactETHForTokens(minAmountOut, [input, output], account, deadline, { value: amountIn });
      } else {
        const token = new Contract(fromToken.address, ERC20_ABI, signer);
        const allowance = BigInt(await token.allowance(account, config.routerAddress));
        if (allowance < amountIn) {
          const approval = await token.approve(config.routerAddress, amountIn);
          toast.info("Confirm token approval in your wallet", { description: approval.hash });
          await approval.wait();
        }
        if (toToken.isNative) {
          transaction = await router.swapExactTokensForETH(amountIn, minAmountOut, [input, output], account, deadline);
        } else {
          transaction = await router.swapExactTokensForTokens(amountIn, minAmountOut, [input, output], account, deadline);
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
        <div><h1 className="text-3xl font-bold">GYDS Mainnet Swap</h1><p className="mt-1 text-sm text-muted-foreground">V2-compatible router · chain 198282 · review every approval and transaction in your wallet.</p></div>
        <Button onClick={() => void connectWallet()} className="gap-2"><Wallet className="size-4" />{account ? `${account.slice(0, 6)}…${account.slice(-4)}` : "Connect wallet"}</Button>
      </header>
      <div role="note" className="flex gap-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-sm"><AlertTriangle className="mt-0.5 size-5 shrink-0 text-amber-600" /><p className="text-muted-foreground">Confirm the router and token addresses independently before trading. This app performs chain and bytecode checks, but does not audit or certify contracts.</p></div>
      <section className="rounded-2xl border border-border bg-card p-5 sm:p-6">
        <div className="mb-5 flex items-center gap-2"><ArrowDownUp className="size-5 text-primary" /><h2 className="font-semibold">Swap tokens</h2></div>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-2 text-sm"><span>You pay</span><Input inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="0.0" /><select aria-label="Token to sell" value={fromAddress} onChange={(event) => setFromAddress(event.target.value)} className="h-10 rounded-md border border-input bg-background px-3"><option value="NATIVE">{tokens[0]?.symbol} (native)</option>{tokens.slice(1).map((token) => <option key={token.address} value={token.address}>{token.symbol}</option>)}</select></label>
          <label className="flex flex-col gap-2 text-sm"><span>You receive</span><Input readOnly value={quote ? displayAmount(quote.amountOut, quote.decimals) : ""} placeholder={quoteLoading ? "Getting quote…" : "Quote"} /><select aria-label="Token to buy" value={toAddress} onChange={(event) => setToAddress(event.target.value)} className="h-10 rounded-md border border-input bg-background px-3"><option value="">Select token</option><option value="NATIVE">{tokens[0]?.symbol} (native)</option>{tokens.slice(1).map((token) => <option key={token.address} value={token.address}>{token.symbol}</option>)}</select></label>
        </div>
        {quoteError && <p role="alert" className="mt-3 text-sm text-destructive">{quoteError.message}</p>}
        {quote && <p className="mt-3 text-xs text-muted-foreground">Estimated output: {displayAmount(quote.amountOut, quote.decimals)} {quote.symbol}. Minimum received uses 0.5% slippage tolerance.</p>}
        <Button onClick={() => void executeSwap()} disabled={swapping || quoteLoading || !quote || !account || !toToken} className="mt-5 w-full gap-2">{swapping ? <Loader2 className="size-4 animate-spin" /> : <ArrowDownUp className="size-4" />}{swapping ? "Confirming transaction…" : "Swap on Mainnet"}</Button>
        <p className="mt-4 break-all text-xs text-muted-foreground">Router: {config.routerAddress}</p>
      </section>
    </main>
  );
}
