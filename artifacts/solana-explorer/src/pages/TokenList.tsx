import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Coins, ArrowRight } from "lucide-react";
import { isAddress } from "ethers";
import { useNetwork } from "@/contexts/NetworkContext";
import { fetchCoinSettings } from "@/lib/networkApi";
import { getNativeCoinForNetwork } from "@/lib/coins";
import { GYD_TOKEN, TGYD_TOKEN } from "@/lib/wallet";

export default function TokenList() {
  const { networkType, network } = useNetwork();
  const navigate = useNavigate();
  const [address, setAddress] = useState("");
  const [error, setError] = useState("");
  const native = getNativeCoinForNetwork(networkType);
  const settings = useQuery({ queryKey: ["coin-settings", networkType, network.chainId], queryFn: fetchCoinSettings, enabled: networkType === "mainnet" });
  const assets = (settings.data ?? []).filter(c => c.contractAddress && isAddress(c.contractAddress));
  const configuredToken = networkType === "mainnet" ? GYD_TOKEN : networkType === "testnet" ? TGYD_TOKEN : null;
  if (configuredToken && !assets.some(c => c.symbol.toLowerCase() === configuredToken.symbol.toLowerCase())) {
    const published = settings.data?.find(c => c.symbol.toLowerCase() === configuredToken.symbol.toLowerCase());
    const address = isAddress(configuredToken.address) ? configuredToken.address : published?.contractAddress ?? null;
    assets.push({
      name: published?.name || configuredToken.symbol,
      symbol: configuredToken.symbol,
      decimals: published?.decimals ?? configuredToken.decimals,
      contractAddress: address && isAddress(address) ? address : null,
      logoUrl: published?.logoUrl || configuredToken.image,
      description: published?.description || (networkType === "mainnet" ? "GYD protocol token. Collateral backing and redemption are not verified." : "Testnet-only TGYD token. It has no USD peg or backing."),
    });
  }
  return <div className="container mx-auto max-w-5xl px-4 py-8 space-y-6">
    <div className="flex items-center gap-3"><Coins className="h-8 w-8 text-primary" /><div><h1 className="text-3xl font-bold">Tokens & coins</h1><p className="text-sm text-muted-foreground">Explore published assets on {network.name}.</p></div></div>
    <div className="grid sm:grid-cols-2 gap-4">
      <Link to="/tokens/native" className="rounded-xl border border-primary/30 bg-card p-5 flex items-center gap-4 hover:bg-primary/5"><img src="/assets/gyds-logo.png" alt="" className="h-12 w-12 rounded-lg" /><div className="flex-1"><h2 className="font-semibold">{native.name} ({native.symbol})</h2><p className="text-xs text-muted-foreground">Native coin · {native.decimals} decimals</p></div><ArrowRight className="h-4 w-4 text-primary" /></Link>
      {assets.map(c => <Link key={c.contractAddress || c.symbol} to={`/tokens/${c.contractAddress || c.symbol.toLowerCase()}`} className="rounded-xl border border-border bg-card p-5 flex items-center gap-4 hover:border-primary/50">{c.logoUrl ? <img src={c.logoUrl} alt="" className="h-12 w-12 rounded-lg" /> : <Coins className="h-10 w-10 text-primary" />}<div className="flex-1 min-w-0"><h2 className="font-semibold">{c.name} ({c.symbol})</h2><p className="text-xs text-muted-foreground truncate font-mono">{c.contractAddress || "Contract address not published"}</p></div><ArrowRight className="h-4 w-4 text-primary" /></Link>)}
    </div>
    {settings.isLoading && <p role="status" className="text-sm text-muted-foreground">Loading published tokens…</p>}
    {settings.isError && <div role="alert" className="text-sm text-muted-foreground">Published tokens could not be loaded. <button onClick={() => settings.refetch()} className="text-primary">Retry token list</button></div>}
    {!settings.isLoading && !settings.isError && assets.length === 0 && <p className="text-sm text-muted-foreground">No deployed token addresses have been published for this network.</p>}
    <div className="rounded-xl border border-border p-5 space-y-3"><h2 className="font-semibold">Already have a contract address?</h2><form onSubmit={e => { e.preventDefault(); if (!isAddress(address.trim())) { setError("Enter a valid 0x token contract address."); return; } setError(""); navigate(`/tokens/${address.trim()}`); }} className="flex gap-2"><Input aria-label="Token contract address" value={address} onChange={e => setAddress(e.target.value)} placeholder="0x token contract address" className="min-w-0 font-mono" /><Button type="submit">View token</Button></form>{error && <p role="alert" className="text-sm text-destructive">{error}</p>}<Link to="/token-balances" className="inline-block text-sm text-primary hover:underline">Look up wallet token balances</Link></div>
  </div>;
}
