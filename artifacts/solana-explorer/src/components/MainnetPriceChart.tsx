import { useState } from "react";
import useSWR from "swr";
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { Activity, Clock3, Loader2 } from "lucide-react";
import { API_BASE_URL } from "@/lib/apiBase";
import { Button } from "@/components/ui/button";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { fetchCoinGeckoHistory, type CoinGeckoHistory } from "@/lib/coinGeckoMarketApi";

const RANGES = [
  { key: "2m", label: "2m" },
  { key: "5m", label: "5m" },
  { key: "30m", label: "30m" },
  { key: "1h", label: "1h" },
  { key: "4h", label: "4h" },
  { key: "6h", label: "6h" },
  { key: "8h", label: "8h" },
  { key: "24h", label: "24h" },
  { key: "7d", label: "1W" },
  { key: "30d", label: "1M" },
  { key: "365d", label: "1Y" },
  { key: "all", label: "ALL" },
] as const;
const COINGECKO_RANGES = [
  { key: "24h", label: "24H" },
  { key: "7d", label: "7D" },
  { key: "30d", label: "1M" },
  { key: "365d", label: "1Y" },
  { key: "all", label: "ALL" },
] as const;

type PriceRange = typeof RANGES[number]["key"];
interface PricePoint {
  timestamp: string;
  price: number;
}
interface PriceHistory {
  pair: string;
  priceUnit?: string;
  tokenAddress?: string | null;
  points: PricePoint[];
  trackingSince?: string | null;
  asOf: string | null;
  historyLimit?: string;
}

interface MainnetPriceChartProps {
  tokenAddress?: string | null;
  tokenSymbol?: string;
  invertNativeQuote?: boolean;
  unavailableReason?: string;
  coingeckoAssetKey?: string;
}

async function fetchPriceHistory(range: PriceRange, tokenAddress?: string, invertNativeQuote = false): Promise<PriceHistory> {
  const query = new URLSearchParams({ range });
  if (tokenAddress) query.set("tokenAddress", tokenAddress);
  if (invertNativeQuote) query.set("asset", "native");
  const response = await fetch(`${API_BASE_URL}/market-price-history?${query.toString()}`, { cache: "no-store" });
  let payload: (Omit<PriceHistory, "points"> & {
    points: Array<{ timestamp: string; price: string | number }>;
    error?: string;
  }) | null = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const message = payload?.error || ([502, 503].includes(response.status)
      ? "The Mainnet quote service is unavailable right now. Try again shortly."
      : `Price history API responded with HTTP ${response.status}.`);
    throw new Error(message);
  }
  if (!payload || !Array.isArray(payload.points)) throw new Error("Mainnet price history returned an invalid response.");
  return { ...payload, points: payload.points.map((point) => ({ ...point, price: Number(point.price) })) };
}

function formatPrice(value: number) {
  return new Intl.NumberFormat("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 8 }).format(value);
}

function formatAxisTime(value: string, range: PriceRange) {
  const date = new Date(value);
  return ["7d", "30d", "365d", "all"].includes(range)
    ? date.toLocaleDateString(undefined, { month: "short", day: "numeric" })
    : date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

export default function MainnetPriceChart({ tokenAddress, tokenSymbol = "GYD", invertNativeQuote = false, unavailableReason, coingeckoAssetKey }: MainnetPriceChartProps) {
  const [range, setRange] = useState<PriceRange>("24h");
  const normalizedAddress = tokenAddress?.trim() || undefined;
  const enabled = !unavailableReason;
  const { data, error, isLoading } = useSWR<PriceHistory | CoinGeckoHistory>(
    enabled ? [coingeckoAssetKey ? "coingecko-price-history" : "mainnet-price-history", coingeckoAssetKey || normalizedAddress || "default-gyd", invertNativeQuote, range] : null,
    ([, address, invert, selectedRange]) => coingeckoAssetKey
      ? fetchCoinGeckoHistory(coingeckoAssetKey, String(selectedRange)).then((history) => ({ ...history, points: history.points.map((point) => ({ ...point, price: Number(point.price) })) }))
      : fetchPriceHistory(selectedRange as PriceRange, address === "default-gyd" ? undefined : address as string, Boolean(invert)),

    {
      refreshInterval: 60_000,
      revalidateOnFocus: true,
      shouldRetryOnError: false,
    },
  );
  const pair = data?.pair || (invertNativeQuote ? "GYDS/GYD" : unavailableReason ? `${tokenSymbol} price history` : coingeckoAssetKey ? `${tokenSymbol} market history` : `${tokenSymbol}/GYDS`);
  const priceUnit = data?.priceUnit || (invertNativeQuote ? "GYD" : "GYDS");
  const visibleRanges = coingeckoAssetKey ? COINGECKO_RANGES : RANGES;
  const chartId = `asset-price-${normalizedAddress?.slice(2, 10) || coingeckoAssetKey?.replace(/[^a-z0-9]/gi, "").slice(0, 8) || (invertNativeQuote ? "native" : "gyd")}`;
  const latest = data?.points.at(-1);
  const currentPrice = latest ? Number(latest.price) : null;
  const firstPrice = data?.points[0] ? Number(data.points[0].price) : null;
  const change = currentPrice !== null && firstPrice !== null && firstPrice !== 0
    ? ((currentPrice - firstPrice) / firstPrice) * 100
    : null;

  return (
    <section className="rounded-2xl border border-border bg-card p-4 sm:p-5" aria-labelledby="mainnet-price-heading">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-primary" aria-hidden="true" />
            <h2 id="mainnet-price-heading" className="text-base font-semibold">{pair}</h2>
            {!unavailableReason && <span className="rounded-full border border-primary/20 bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">{coingeckoAssetKey ? "COINGECKO" : "MAINNET DEX"}</span>}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">{unavailableReason ? "Market quote unavailable" : coingeckoAssetKey ? `CoinGecko market data · 1 ${tokenSymbol} in ${priceUnit}` : `Live router quote · 1 ${tokenSymbol} in ${priceUnit}`}</p>
        </div>
        <div className="text-left sm:text-right">
          <p className="font-mono text-2xl font-semibold tabular-nums">
            {currentPrice === null ? "—" : formatPrice(currentPrice)} <span className="text-sm font-medium text-muted-foreground">{priceUnit}</span>
          </p>
          <p className={`mt-1 text-xs tabular-nums ${change === null ? "text-muted-foreground" : change >= 0 ? "text-primary" : "text-destructive"}`}>
            {change === null ? (unavailableReason ? "No configured market quote" : "Waiting for price history") : `${change >= 0 ? "+" : ""}${change.toFixed(2)}% in selected range`}
          </p>
        </div>
      </div>

      {!unavailableReason && <div className="mt-4 flex flex-wrap gap-1" role="group" aria-label="Price chart time range">
        {visibleRanges.map((item) => (
          <Button
            key={item.key}
            type="button"
            variant={range === item.key ? "default" : "ghost"}
            size="sm"
            aria-pressed={range === item.key}
            className="h-8 min-w-10 px-2 text-xs"
            onClick={() => setRange(item.key as PriceRange)}
          >
            {item.label}
          </Button>
        ))}
      </div>}

      <div className="mt-3 h-52 w-full sm:h-64" role="img" aria-label={`${pair} price history for the last ${range}`}>
        {unavailableReason ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
            <Clock3 className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
            <p className="text-sm font-medium">No price source for this asset</p>
            <p className="max-w-md text-xs leading-relaxed text-muted-foreground">{unavailableReason}</p>
          </div>
        ) : isLoading && !data ? (
          <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />Loading {coingeckoAssetKey ? "CoinGecko" : "Mainnet quote"} history
          </div>
        ) : error ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
            <p className="text-sm font-medium">{tokenSymbol} price is unavailable</p>
            <p className="max-w-md text-xs leading-relaxed text-muted-foreground">{error.message}</p>
          </div>
        ) : data?.points.length ? (
          <ChartContainer
            id={chartId}
            config={{ price: { label: `${priceUnit} per ${tokenSymbol}`, color: "var(--chart-1)" } }}
            className="h-full w-full aspect-auto"
          >
            <AreaChart data={data.points} margin={{ top: 8, right: 6, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="gydPriceFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--color-price)" stopOpacity={0.22} />
                  <stop offset="100%" stopColor="var(--color-price)" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} stroke="hsl(var(--border))" strokeDasharray="3 5" />
              <XAxis
                dataKey="timestamp"
                tickFormatter={(value: string) => formatAxisTime(value, range)}
                tickLine={false}
                axisLine={false}
                minTickGap={32}
                tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }}
              />
              <YAxis
                orientation="right"
                tickLine={false}
                axisLine={false}
                width={64}
                domain={["dataMin", "dataMax"]}
                tickFormatter={(value: number) => formatPrice(value)}
                tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }}
              />
              <ChartTooltip
                content={
                  <ChartTooltipContent
                    hideLabel
                    formatter={(value) => <span className="font-mono">{formatPrice(Number(value))} {priceUnit} per {tokenSymbol}</span>}
                  />
                }
                labelFormatter={(label) => new Date(String(label)).toLocaleString()}
              />
              <Area type="monotone" dataKey="price" name={`${priceUnit} per ${tokenSymbol}`} stroke="var(--color-price)" strokeWidth={2} fill="url(#gydPriceFill)" dot={data.points.length === 1} isAnimationActive={false} />
            </AreaChart>
          </ChartContainer>
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
            <Clock3 className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
            <p className="text-sm font-medium">{coingeckoAssetKey ? "No historical market prices available" : "Tracking starts with the first Mainnet quote"}</p>
            <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
              {coingeckoAssetKey && data && "historyLimit" in data ? data.historyLimit : "Historical prices are collected from now onward. Earlier chart periods will fill in as real DEX snapshots accumulate."}
              {data && "trackingSince" in data && data.trackingSince ? ` Tracking began ${new Date(data.trackingSince).toLocaleString()}.` : ""}
            </p>
          </div>
        )}
      </div>
      <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
        {data?.asOf ? `Last sampled ${new Date(data.asOf).toLocaleString()}. ` : ""}
        {coingeckoAssetKey ? "Market data supplied by CoinGecko; source and listing accuracy depend on the mapped CoinGecko ID." : "DEX quote only; assets need configured liquidity to produce a market price. History starts when tracking is enabled and is not backfilled."}
      </p>
    </section>
  );
}
