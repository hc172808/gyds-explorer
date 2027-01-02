import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BrowserProvider, Contract, isAddress } from "ethers";
import { ArrowLeft, Coins, Copy, Wallet } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useNetwork } from "@/contexts/NetworkContext";
import { formatUnitsRaw, getNativeCoinForNetwork, getTokenCoinForNetwork, GYDS_INITIAL_PRICE_USD } from "@/lib/coins";
import { fetchCoinSettings } from "@/lib/networkApi";
import MainnetPriceChart from "@/components/MainnetPriceChart";
import { getEthereumProvider } from "@/lib/ethereumProvider";
import { fetchTokenDetails, fetchTokenHolding, fetchRecentTokenTransfers, fetchIndexedTokenTransfers, validateTokenSend, validateTokenChain, type IndexedTokenTransferHistory } from "@/lib/tokenDetails";
import { rpcCall } from "@/lib/rpc";
import { addTokenToWallet, getWalletError, GYD_TOKEN, TGYD_TOKEN } from "@/lib/wallet";
import { localTokenStorageKey } from "@/lib/networkConfig";
import { fetchCoinGeckoConfig, fetchCoinGeckoMarket, type CoinGeckoMarketData } from "@/lib/coinGeckoMarketApi";

const short = (value: string) => `${value.slice(0, 8)}…${value.slice(-6)}`;
const unavailable = "Not available";
function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="rounded-xl border border-border bg-card p-5 space-y-4"><h2 className="text-lg font-semibold">{title}</h2>{children}</section>;
}
function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return <div className="space-y-1 min-w-0"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="text-sm break-words">{value}</dd></div>;
}
export default function TokenDetail() {
  const { contractAddress = "" } = useParams();
  const { network, networkType } = useNetwork();
  const [params, setParams] = useSearchParams();
  const client = useQueryClient();
  const native = contractAddress === "native";
  const catalogSymbol = contractAddress.toLowerCase();
  const catalogAsset = catalogSymbol === "gyd" && networkType === "mainnet"
    ? getTokenCoinForNetwork("mainnet")
    : catalogSymbol === "tgyd" && networkType === "testnet"
      ? getTokenCoinForNetwork("testnet")
      : null;
  const configuredTokenAddress = catalogSymbol === "gyd" ? GYD_TOKEN.address : catalogSymbol === "tgyd" ? TGYD_TOKEN.address : "";
  const catalogLogo = catalogSymbol === "gyd" ? GYD_TOKEN.image : catalogSymbol === "tgyd" ? TGYD_TOKEN.image : null;
  const valid = native || Boolean(catalogAsset) || isAddress(contractAddress);
  const coin = getNativeCoinForNetwork(networkType);
  const identity = [networkType, network.chainId, ...network.rpcEndpoints];
  const [wallet, setWallet] = useState("");
  const [recipient, setRecipient] = useState("");
  const [amount, setAmount] = useState("");
  const [confirmedHash, setConfirmedHash] = useState("");
  const settings = useQuery({ queryKey: ["coin-settings", networkType, network.chainId], queryFn: fetchCoinSettings, enabled: networkType === "mainnet" });
  const savedAddress = settings.data?.find(c => c.symbol.toLowerCase() === catalogSymbol)?.contractAddress;
  const catalogAddress = savedAddress || configuredTokenAddress;
  const tokenAddress = isAddress(contractAddress) ? contractAddress : isAddress(catalogAddress) ? catalogAddress : "";
  const details = useQuery({ queryKey: ["token-details", tokenAddress, ...identity], queryFn: () => fetchTokenDetails(tokenAddress, network.chainId), enabled: valid && !native && Boolean(tokenAddress), retry: false });
  const holding = useQuery({ queryKey: ["token-holding", tokenAddress, wallet, ...identity], queryFn: async () => { if (!native) return fetchTokenHolding(tokenAddress, wallet, network.chainId); await validateTokenChain(network.chainId); return BigInt(String(await rpcCall("eth_getBalance", [wallet, "latest"]))); }, enabled: Boolean(wallet) && valid && (native || Boolean(details.data)), retry: false });
  const page = Math.max(1, Number.parseInt(params.get("page") || "1", 10) || 1);
  const indexedHistory = network.chainId === 198282;
  const history = useQuery<IndexedTokenTransferHistory | Awaited<ReturnType<typeof fetchRecentTokenTransfers>>>({ queryKey: ["token-transfers", tokenAddress, ...identity, indexedHistory ? page : "recent"], queryFn: () => indexedHistory ? fetchIndexedTokenTransfers(tokenAddress, network.chainId, (page - 1) * 20) : fetchRecentTokenTransfers(tokenAddress, network.chainId), enabled: Boolean(details.data) && !native, retry: false, refetchInterval: indexedHistory ? 15000 : false });
  const metadata = settings.data?.find(c => native ? !c.contractAddress && c.symbol === coin.symbol : c.contractAddress?.toLowerCase() === tokenAddress.toLowerCase() || c.symbol.toLowerCase() === catalogAsset?.symbol.toLowerCase());
  const token = details.data;
  const marketAssetKey = native ? `native:${coin.symbol.toLowerCase()}` : (tokenAddress || metadata?.contractAddress) ? (tokenAddress || metadata?.contractAddress || "").toLowerCase() : catalogAsset ? `symbol:${catalogAsset.symbol.toLowerCase()}` : "";
  const marketMappings = useQuery({ queryKey: ["coingecko-config"], queryFn: fetchCoinGeckoConfig, enabled: valid && networkType === "mainnet", staleTime: 60_000, retry: false });
  const configuredMarketAsset = marketMappings.data?.assets.find(asset => asset.assetKey === marketAssetKey);
  const market = useQuery<CoinGeckoMarketData>({ queryKey: ["coingecko-market", marketAssetKey], queryFn: () => fetchCoinGeckoMarket(marketAssetKey), enabled: Boolean(configuredMarketAsset), staleTime: 60_000, refetchInterval: 60_000, retry: false });
  const decimals = native ? coin.decimals : token?.decimals ?? metadata?.decimals ?? catalogAsset?.decimals ?? 0;
  const symbol = native ? coin.symbol : token?.symbol ?? catalogAsset?.symbol ?? "Token";
  const name = native ? metadata?.name || coin.name : token?.name || metadata?.name || catalogAsset?.name || "Token details";
  const connect = useMutation({ mutationFn: async () => {
    const provider = getEthereumProvider();
    if (!provider) throw new Error("Open this page in an EVM-compatible wallet browser or connect a browser wallet.");
    const accounts = await provider.request({ method: "eth_requestAccounts" });
    if (!Array.isArray(accounts) || !isAddress(accounts[0])) throw new Error("The wallet did not return a valid account.");
    return String(accounts[0]);
  }, onSuccess: setWallet, onError: e => toast.error(e.message) });
  const importToken = useMutation({ mutationFn: async () => {
    const provider = getEthereumProvider();
    if (!provider || !token) throw new Error("Connect a compatible wallet first.");
    const chain = BigInt(String(await provider.request({ method: "eth_chainId" })));
    if (network.chainId === null || chain !== BigInt(network.chainId)) throw new Error("Switch your wallet to the selected network before importing this token.");
    await addTokenToWallet({
      address: token.address,
      symbol: token.symbol,
      decimals: token.decimals,
      image: catalogLogo || metadata?.logoUrl,
    }, provider);
    const storageKey = localTokenStorageKey();
    const existing = JSON.parse(localStorage.getItem(storageKey) || "[]") as Array<{ address?: string }>;
    const registry = Array.isArray(existing) ? existing : [];
    localStorage.setItem(storageKey, JSON.stringify([
      { address: token.address, name: token.name, symbol: token.symbol, decimals: token.decimals },
      ...registry.filter(entry => entry.address?.toLowerCase() !== token.address.toLowerCase()),
    ]));
  }, onSuccess: () => toast.success("Token added to wallet and explorer balances"), onError: e => toast.error(getWalletError(e, "token")) });
  const send = useMutation({ mutationFn: async () => {
    const provider = getEthereumProvider();
    if (!provider || !token || !wallet || holding.data === undefined) throw new Error("Connect your wallet and load its token balance first.");
    const raw = validateTokenSend(recipient.trim(), amount.trim(), token.decimals, holding.data);
    if (recipient.trim().toLowerCase() === token.address.toLowerCase()) throw new Error("Use a recipient wallet address, not this token's contract address.");
    const browser = new BrowserProvider(provider);
    const active = await browser.getNetwork();
    if (network.chainId === null || active.chainId !== BigInt(network.chainId)) throw new Error("Switch your wallet to the selected network before sending.");
    const signer = await browser.getSigner();
    if ((await signer.getAddress()).toLowerCase() !== wallet.toLowerCase()) throw new Error("Your wallet account changed. Connect the current account before sending.");
    const contract = new Contract(token.address, ["function transfer(address,uint256) returns (bool)"], signer);
    const tx = await contract.transfer(recipient.trim(), raw);
    const receipt = await tx.wait();
    if (!receipt || receipt.status !== 1) throw new Error("The transfer was not confirmed successfully.");
    return tx.hash as string;
  }, onSuccess: hash => { setConfirmedHash(hash); setAmount(""); client.invalidateQueries({ queryKey: ["token-holding", tokenAddress] }); client.invalidateQueries({ queryKey: ["token-transfers", tokenAddress] }); toast.success("Token transfer confirmed"); }, onError: e => toast.error(e.message) });
  const copy = async (value: string) => { try { await navigator.clipboard.writeText(value); toast.success("Copied to clipboard"); } catch { toast.error("Could not copy. Select and copy the address manually."); } };
  const setFilter = (key: string, value: string) => setParams(previous => { const next = new URLSearchParams(previous); next.set(key, value); if (key !== "page") next.set("page", "1"); return next; });
  const search = params.get("search") || "", type = params.get("type") || "all";
  const filtered = (history.data?.transfers ?? []).filter(t => (type === "all" || t.type === type) && `${t.hash} ${t.from} ${t.to}`.toLowerCase().includes(search.toLowerCase()));
  const pages = Math.max(1, Math.ceil(indexedHistory ? (history.data?.total ?? 0) / 20 : filtered.length / 20));
  if (!valid) return <div className="container max-w-5xl mx-auto p-8 space-y-4"><h1 className="text-2xl font-bold">Invalid token address</h1><p className="text-muted-foreground">Use a valid 0x contract address from the selected network.</p><Link to="/tokens" className="text-primary">Back to tokens</Link></div>;
  return <div className="container mx-auto max-w-6xl px-4 py-8 space-y-6">
    <Link to="/tokens" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-primary"><ArrowLeft className="h-4 w-4" /> All tokens</Link>
    <header className="flex flex-wrap justify-between gap-4 items-center"><div className="flex gap-4 items-center">{metadata?.logoUrl || catalogLogo || native ? <img src={catalogLogo || metadata?.logoUrl || "/assets/gyds-logo.png"} alt="" className="h-14 w-14 rounded-xl" /> : <div className="rounded-xl bg-primary/10 p-3"><Coins className="h-8 w-8 text-primary" /></div>}<div><p className="text-xs text-primary uppercase tracking-widest">{network.name} · {native ? "Native coin" : catalogAsset && !tokenAddress ? "Token information" : "Token contract"}</p><h1 className="text-3xl font-bold">{name}</h1><p className="text-sm text-muted-foreground">{symbol} · Chain ID {network.chainId ?? "Custom"}</p></div></div><Button variant="outline" onClick={() => { details.refetch(); history.refetch(); if (wallet) holding.refetch(); }} disabled={native || !tokenAddress}>Refresh token</Button></header>
    {details.isLoading && <div role="status" className="rounded-xl border border-border bg-card p-6 animate-pulse">Reading token contract…</div>}
    {details.isError && <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-5 space-y-3"><p>{details.error.message}</p><Button variant="outline" onClick={() => details.refetch()}>Retry token details</Button></div>}
    <p className="text-sm text-muted-foreground leading-relaxed">{metadata?.description || (native ? "Native currency used to pay transaction gas on this network." : catalogAsset?.description || "No verified description has been published for this contract.")}</p>
    {catalogAsset && !tokenAddress && <div role="status" className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">This asset has no verified contract address configured on {network.name}. Contract supply, wallet balances, transfers, and transaction history are unavailable until its deployment is verified.</div>}
    {(native || token || catalogAsset) && <>
      <Panel title="Token overview"><dl className="grid grid-cols-2 md:grid-cols-4 gap-5"><Field label={market.data?.price !== null && market.data?.price !== undefined ? "Current market price" : native && networkType === "mainnet" ? "Launch reference (fallback)" : "Current market price"} value={market.data?.price !== null && market.data?.price !== undefined ? `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 8 }).format(market.data.price)} ${market.data.currency}` : market.isLoading ? "Loading…" : native && networkType === "mainnet" ? `$${GYDS_INITIAL_PRICE_USD} USD · display-only` : unavailable} />{native && networkType === "mainnet" && market.data?.price !== null && market.data?.price !== undefined && <Field label="Launch reference (not live price)" value={`$${GYDS_INITIAL_PRICE_USD}`} />}<Field label="24-hour change" value={market.data?.change24h !== null && market.data?.change24h !== undefined ? `${market.data.change24h >= 0 ? "+" : ""}${market.data.change24h.toFixed(2)}%` : unavailable} /><Field label="Market capitalization" value={market.data?.marketCap !== null && market.data?.marketCap !== undefined ? new Intl.NumberFormat(undefined, { style: "currency", currency: market.data.currency, notation: "compact", maximumFractionDigits: 2 }).format(market.data.marketCap) : unavailable} /><Field label="Trading volume" value={market.data?.volume24h !== null && market.data?.volume24h !== undefined ? new Intl.NumberFormat(undefined, { style: "currency", currency: market.data.currency, notation: "compact", maximumFractionDigits: 2 }).format(market.data.volume24h) : unavailable} /><Field label="Total supply" value={token ? `${formatUnitsRaw(token.totalSupply, decimals, { grouping: true })} ${symbol}` : native ? "Not independently verified" : "Unavailable until a deployed contract is verified"} /><Field label="Circulating supply" value={unavailable} /><Field label="Maximum supply" value={unavailable} /><Field label="Number of holders" value="Not indexed" /></dl>{market.data && <p className="text-xs text-muted-foreground">{market.data.provider === "coingecko" ? "CoinGecko" : market.data.provider === "coinmarketcap" ? "CoinMarketCap" : "Custom market API"} · {market.data.coinGeckoId} · last updated {new Date(market.data.asOf).toLocaleString()}</p>}{market.isError && configuredMarketAsset && <p role="status" className="text-xs text-muted-foreground">{configuredMarketAsset.provider === "coingecko" ? "CoinGecko" : configuredMarketAsset.provider === "coinmarketcap" ? "CoinMarketCap" : "Custom market API"} data unavailable: {market.error.message}</p>}</Panel>
      <MainnetPriceChart
        tokenAddress={native ? undefined : tokenAddress || metadata?.contractAddress || undefined}
        tokenSymbol={symbol}
        coingeckoAssetKey={configuredMarketAsset?.provider === "coingecko" ? configuredMarketAsset.assetKey : undefined}
        invertNativeQuote={native && networkType === "mainnet"}
        unavailableReason={configuredMarketAsset && configuredMarketAsset.provider !== "coingecko"
          ? `Price history is currently supported only for CoinGecko mappings; ${configuredMarketAsset.provider === "coinmarketcap" ? "CoinMarketCap" : "your custom API"} still supplies the live quote above.`
          : native && networkType !== "mainnet"
          ? `No configured DEX quote history is available for native ${symbol} on ${network.name}.`
          : !native && networkType !== "mainnet"
            ? "Configured DEX price history is available for Mainnet assets only."
            : !native && !tokenAddress && !metadata?.contractAddress
              ? "A verified contract address is required before this asset can be quoted."
              : undefined}
      />
      <div className="grid lg:grid-cols-2 gap-6"><Panel title="Your holdings">
        {!native && !token ? <p className="text-sm text-muted-foreground">Holdings are unavailable until this token has a verified deployed contract.</p> : !wallet ? <><p className="text-sm text-muted-foreground">Connect your wallet to read your balance. Connecting does not send a transaction.</p><Button onClick={() => connect.mutate()} disabled={connect.isPending}><Wallet className="h-4 w-4 mr-2" />Connect wallet</Button></> : <><p className="font-mono text-xs break-all">{wallet}</p><p className="text-2xl font-mono">{holding.isLoading ? "Loading balance…" : holding.data !== undefined ? `${formatUnitsRaw(holding.data, decimals, { maxFractionDigits: decimals })} ${symbol}` : "Balance unavailable"}</p>{holding.isError && <button className="text-sm text-primary" onClick={() => holding.refetch()}>Retry wallet balance</button>}<p className="text-xs text-muted-foreground">Portfolio value and allocation require verified market prices.</p><Button variant="outline" onClick={() => copy(wallet)}><Copy className="h-4 w-4 mr-2" />Receive: copy wallet address</Button><Button variant="ghost" onClick={() => connect.mutate()}>Reconnect wallet</Button></>}
        {native ? <Link to="/wallet/setup" className="block text-sm text-primary">Add network to wallet</Link> : token ? <Button variant="outline" onClick={() => importToken.mutate()} disabled={importToken.isPending}>Add token to wallet</Button> : <p className="text-xs text-muted-foreground">Wallet import becomes available after a contract address is verified.</p>}
            </Panel><Panel title="Send token">{native ? <Link to="/wallet" className="text-sm text-primary">Open wallet to send {symbol}</Link> : token ? <form onSubmit={e => { e.preventDefault(); send.mutate(); }} className="space-y-3"><label className="block text-xs text-muted-foreground">Recipient wallet address<Input aria-label="Recipient wallet address" value={recipient} onChange={e => setRecipient(e.target.value)} placeholder="0x…" className="mt-1 font-mono" /></label><label className="block text-xs text-muted-foreground">Token amount<Input aria-label="Token amount" inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} placeholder="0.00" className="mt-1" /></label><p className="text-xs text-muted-foreground">Your wallet will request approval. You need {coin.symbol} for gas. Never send tokens to their own contract.</p><Button type="submit" disabled={!wallet || holding.data === undefined || send.isPending}>{send.isPending ? "Awaiting wallet confirmation…" : "Review in wallet"}</Button>{confirmedHash && <Link to={`/tx/${confirmedHash}`} className="block text-sm text-primary">View confirmed transfer</Link>}</form> : <p className="text-sm text-muted-foreground">Transfers are unavailable until a deployed token contract is verified.</p>}</Panel>
</div>
      <Panel title="Contract information"><dl className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5"><Field label="Contract address" value={native ? "Not applicable — native currency" : tokenAddress ? <div className="flex gap-2 items-start"><Link to={`/address/${tokenAddress}`} className="font-mono text-primary break-all">{tokenAddress}</Link><button aria-label="Copy contract address" onClick={() => copy(tokenAddress)}><Copy className="h-4 w-4" /></button></div> : "Not configured or verified on this network"} /><Field label="Blockchain network" value={`${network.name} · ${network.chainId ?? "Custom chain"}`} /><Field label="Token standard" value={native ? "Native currency" : token ? "ERC-20 metadata readable" : "Not verified until deployment"} /><Field label="Decimals" value={decimals} /><Field label="Owner" value={token?.owner ? <Link to={`/address/${token.owner}`} className="text-primary font-mono break-all">{token.owner}</Link> : unavailable} /><Field label="Pausable state" value={token?.paused === null || !token ? "Not reported by contract" : token.paused ? "Paused" : "Not paused"} /><Field label="Contract creator / creation transaction" value="Not indexed" /><Field label="Verified source status" value="Not verified by this explorer" /><Field label="Minting / burning permissions" value="Not independently verified" /></dl></Panel>
      {!native && tokenAddress && token && <Panel title="Transaction history"><p className="text-xs text-muted-foreground">{indexedHistory ? `Full-chain Transfer index: block ${history.data?.indexedThrough ?? "not started"}; ${history.data?.total ?? 0} event(s) indexed for this token.` : history.data ? `Transfer events from blocks ${history.data.fromBlock}–${history.data.toBlock}. This is a bounded recent scan.` : "Scanning the most recent 2,000 blocks for Transfer events."} Token logs include transfers, mints, and burns; mined events are not a guarantee of finality.</p><div className="flex flex-wrap gap-3"><Input aria-label="Search token transactions" placeholder="Search hash or address" value={search} onChange={e => setFilter("search", e.target.value)} className="flex-1 min-w-0" /><select aria-label="Transaction type" value={type} onChange={e => setFilter("type", e.target.value)} className="rounded-md bg-background border border-border px-3 py-2 text-sm"><option value="all">All transfers</option><option value="transfer">Transfers</option><option value="mint">Minting</option><option value="burn">Burning</option></select></div>
        {history.isLoading ? <p role="status">Loading transfer events…</p> : history.isError ? <div role="alert"><p className="text-sm text-muted-foreground">Transfer history unavailable: {history.error.message}</p><Button variant="outline" onClick={() => history.refetch()}>Retry transfers</Button></div> : filtered.length === 0 ? <p className="py-6 text-center text-sm text-muted-foreground">No matching Transfer events in the scanned block range.</p> : <div className="overflow-x-auto"><table className="w-full text-sm whitespace-nowrap"><thead><tr className="text-muted-foreground border-b border-border">{["Transaction", "Type", "From", "To", "Amount", "Block", "Status"].map(h => <th key={h} className="text-left py-3 pr-5 font-normal">{h}</th>)}</tr></thead><tbody>{(indexedHistory ? filtered : filtered.slice((page - 1) * 20, page * 20)).map(t => <tr key={`${t.hash}:${t.index}`} className="border-b border-border/50"><td className="py-3 pr-5"><Link to={`/tx/${t.hash}`} className="text-primary font-mono">{short(t.hash)}</Link></td><td className="pr-5 capitalize">{t.type}</td><td className="pr-5"><Link to={`/address/${t.from}`} className="text-primary font-mono">{short(t.from)}</Link></td><td className="pr-5"><Link to={`/address/${t.to}`} className="text-primary font-mono">{short(t.to)}</Link></td><td className="pr-5 font-mono">{formatUnitsRaw(t.amount, decimals)} {symbol}</td><td className="pr-5"><Link to={`/block/${t.block}`} className="text-primary">{t.block}</Link></td><td>Mined event</td></tr>)}</tbody></table></div>}
        {filtered.length > 0 && <div className="flex items-center justify-between"><Button variant="outline" disabled={page <= 1} onClick={() => setFilter("page", String(page - 1))}>Previous</Button><span className="text-xs text-muted-foreground">Page {page} of {pages}</span><Button variant="outline" disabled={page >= pages} onClick={() => setFilter("page", String(page + 1))}>Next</Button></div>}
      </Panel>}
      <div className="grid md:grid-cols-2 gap-6"><Panel title="Holder analytics"><p className="text-sm text-muted-foreground">Holder count, top holders and distribution are unavailable until complete token transfer indexing is connected. Recent logs cannot establish all current holders.</p></Panel><Panel title="Tokenomics & ecosystem"><p className="text-sm text-muted-foreground">No verified allocation or vesting data has been published. Reserves, redemption, peg maintenance, staking, audits and oracle integrations are not verified here.</p>{native && <p className="text-sm text-muted-foreground">{symbol} is the native gas currency; other utilities require verified implementation data.</p>}</Panel></div>
    </>}
  </div>;
}
