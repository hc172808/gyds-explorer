import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, Coins, Loader2, RefreshCw } from "lucide-react";
import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import { fetchCoinSettings, type CoinSetting } from "@/lib/networkApi";
import { Button } from "@/components/ui/button";
import { useNetwork } from "@/contexts/NetworkContext";
import { getNativeCoinForNetwork, getTokenCoinForNetwork } from "@/lib/coins";
import { GYD_TOKEN, TGYD_TOKEN } from "@/lib/wallet";

function fallbackCoins(networkType: "mainnet" | "testnet" | "custom"): CoinSetting[] {
  const native = getNativeCoinForNetwork(networkType);
  const token = getTokenCoinForNetwork(networkType);
  const configuredToken = networkType === "mainnet" ? GYD_TOKEN : networkType === "testnet" ? TGYD_TOKEN : null;
  return [
    {
      symbol: native.symbol,
      name: native.name,
      decimals: native.decimals,
      contractAddress: null,
      logoUrl: import.meta.env.VITE_NATIVE_COIN_LOGO_URL || "/assets/gyds-logo.png",
      description: native.description,
    },
    ...(token ? [{
      symbol: token.symbol,
      name: token.name,
      decimals: configuredToken?.decimals ?? token.decimals,
      contractAddress: configuredToken?.address || null,
      logoUrl: configuredToken?.image || import.meta.env.VITE_GYD_LOGO_URL || "/assets/gyd-logo.png",
      description: token.description,
    }] : []),
  ];
}

function mergePublishedCoins(published: CoinSetting[], defaults: CoinSetting[]): CoinSetting[] {
  const publishedBySymbol = new Map(published.map((coin) => [coin.symbol.toLowerCase(), coin]));
  const defaultSymbols = new Set(defaults.map((coin) => coin.symbol.toLowerCase()));
  const configured = defaults.map((fallback) => {
    const coin = publishedBySymbol.get(fallback.symbol.toLowerCase());
    if (!coin) return fallback;
    return {
      ...fallback,
      ...coin,
      contractAddress: coin.contractAddress || fallback.contractAddress,
      logoUrl: coin.logoUrl || fallback.logoUrl,
      description: coin.description || fallback.description,
    };
  });
  return [...configured, ...published.filter((coin) => !defaultSymbols.has(coin.symbol.toLowerCase()))];
}

export default function AboutCoins() {
  const { networkType } = useNetwork();
  const nativeCoin = getNativeCoinForNetwork(networkType);
  const tokenCoin = getTokenCoinForNetwork(networkType);
  const [coins, setCoins] = useState<CoinSetting[]>(() => fallbackCoins(networkType));
  const [loading, setLoading] = useState(false);
  const [apiAvailable, setApiAvailable] = useState(false);

  const loadCoins = useCallback(async () => {
    if (networkType !== "mainnet") {
      setCoins(fallbackCoins(networkType));
      setApiAvailable(false);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const settings = await fetchCoinSettings();
      setCoins(mergePublishedCoins(settings, fallbackCoins(networkType)));
      setApiAvailable(true);
    } catch {
      setApiAvailable(false);
    } finally {
      setLoading(false);
    }
  }, [networkType]);

  useEffect(() => {
    loadCoins();
  }, [loadCoins]);

  return (
    <div className="container mx-auto max-w-4xl px-4 py-10">
      <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="space-y-8">
        <div className="flex items-start justify-between gap-4">
          <div>
            <Link to="/" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-primary mb-5">
              <ArrowLeft className="w-4 h-4" /> Back
            </Link>
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-primary/10">
                <Coins className="w-6 h-6 text-primary" />
              </div>
              <div>
                <h1 className="text-3xl font-bold">About the coins</h1>
                <p className="text-sm text-muted-foreground mt-1">
                  {networkType === "testnet"
                    ? "TGYDS is the native test coin. TGYD is a capped test token with no USD peg or backing."
                    : networkType === "custom"
                      ? "Native coin information for the selected custom RPC."
                      : `The native ${nativeCoin.symbol} coin and the ${tokenCoin?.symbol ?? "ERC-20"} token on GYDSChain.`}
                </p>
              </div>
            </div>
          </div>
          <Button variant="ghost" size="sm" onClick={loadCoins} disabled={loading} className="gap-1.5">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
          </Button>
        </div>

        {networkType === "mainnet" && !apiAvailable && (
          <div className="rounded-lg border border-border bg-secondary/40 px-4 py-3 text-xs text-muted-foreground">
            Showing the built-in coin information. Admin-published descriptions will appear here when the API is connected.
          </div>
        )}

        <div className="grid gap-5 md:grid-cols-2">
          {coins.map((coin) => (
            <article key={coin.symbol} className="rounded-2xl border border-border bg-card p-6 glow-card">
              <div className="flex items-start gap-4">
                <img src={coin.logoUrl || "/assets/gyds-logo.png"} alt="" className="h-14 w-14 rounded-2xl border border-border bg-secondary object-cover" />
                <div>
                  <p className="text-xs uppercase tracking-[0.2em] text-primary">{coin.symbol}</p>
                  <h2 className="mt-1 text-2xl font-semibold">{coin.contractAddress || coin.symbol === nativeCoin.symbol || coin.symbol === tokenCoin?.symbol ? <Link to={`/tokens/${coin.contractAddress || (coin.symbol === nativeCoin.symbol ? "native" : coin.symbol.toLowerCase())}`} className="hover:text-primary">{coin.name}</Link> : coin.name}</h2>
                  <p className="mt-1 text-xs text-muted-foreground">{coin.decimals} decimal places</p>
                </div>
              </div>
              <p className="mt-6 text-sm leading-7 text-muted-foreground">{coin.description || "No description has been published yet."}</p>
            </article>
          ))}
        </div>

        {loading && (
          <div className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin text-primary" /> Loading published settings…
          </div>
        )}

        <div className="flex flex-wrap gap-4 text-sm text-muted-foreground">
          <Link to="/wallet" className="hover:text-primary hover:underline">Open wallet</Link>
          <Link to="/token-balances" className="hover:text-primary hover:underline">Look up balances</Link>
        </div>
      </motion.div>
    </div>
  );
}
