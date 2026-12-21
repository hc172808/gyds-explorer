import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { request as httpsRequest } from "node:https";
import { Router } from "express";
import { eq } from "drizzle-orm";
import { db } from "@workspace/db";
import { systemSettingsTable } from "@workspace/db/schema";
import { requireAdmin, type AdminRequest } from "../middlewares/requireAdmin";
import { requireFeatureEnabled } from "../middlewares/requireFeatureEnabled";

const router = Router();
const CONFIG_KEY = "coingecko_market_config";
const API_BASE = "https://api.coingecko.com/api/v3";
const MAX_ASSETS = 60;
const MARKET_TTL_MS = 60_000;
const HISTORY_TTL_MS = 5 * 60_000;
const CACHE_LIMIT = 200;
const HISTORY_DAYS = { "24h": "1", "7d": "7", "30d": "30", "365d": "365", all: "max" } as const;

type HistoryRange = keyof typeof HISTORY_DAYS;
export type MarketProvider = "coingecko" | "coinmarketcap" | "custom";
export interface CoinGeckoAssetConfig {
  assetKey: string;
  name: string;
  symbol: string;
  coinGeckoId: string;
  provider: MarketProvider;
  vsCurrency: string;
}
export interface CustomMarketApiConfig {
  urlTemplate: string;
  apiKeyHeader: string;
  apiKeyPrefix: string;
  pricePath: string;
  change24hPath: string;
  marketCapPath: string;
  volume24hPath: string;
  asOfPath: string;
}
interface CoinGeckoConfig { assets: CoinGeckoAssetConfig[]; customApi: CustomMarketApiConfig }
interface CacheEntry { expiresAt: number; value: unknown }
const cache = new Map<string, CacheEntry>();
const EMPTY_CUSTOM_API: CustomMarketApiConfig = {
  urlTemplate: "", apiKeyHeader: "Authorization", apiKeyPrefix: "Bearer ", pricePath: "", change24hPath: "", marketCapPath: "", volume24hPath: "", asOfPath: "",
};

function normalizeAssetKey(value: unknown): string | null {
  if (typeof value !== "string" || value.trim().length > 80) return null;
  const key = value.trim();
  if (/^0x[a-f\d]{40}$/i.test(key)) return key.toLowerCase();
  if (/^(native|symbol):[a-z\d][a-z\d._-]{0,19}$/i.test(key)) {
    const [kind, symbol] = key.split(":");
    return `${kind.toLowerCase()}:${symbol.toLowerCase()}`;
  }
  return null;
}

function validateCustomApi(value: unknown): { config?: CustomMarketApiConfig; error?: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { config: EMPTY_CUSTOM_API };
  const item = value as Record<string, unknown>;
  const config: CustomMarketApiConfig = {
    urlTemplate: typeof item.urlTemplate === "string" ? item.urlTemplate.trim() : "",
    apiKeyHeader: typeof item.apiKeyHeader === "string" ? item.apiKeyHeader.trim() : "Authorization",
    apiKeyPrefix: typeof item.apiKeyPrefix === "string" ? item.apiKeyPrefix : "Bearer ",
    pricePath: typeof item.pricePath === "string" ? item.pricePath.trim() : "",
    change24hPath: typeof item.change24hPath === "string" ? item.change24hPath.trim() : "",
    marketCapPath: typeof item.marketCapPath === "string" ? item.marketCapPath.trim() : "",
    volume24hPath: typeof item.volume24hPath === "string" ? item.volume24hPath.trim() : "",
    asOfPath: typeof item.asOfPath === "string" ? item.asOfPath.trim() : "",
  };
  const headerName = config.apiKeyHeader.toLowerCase();
  if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,64}$/.test(config.apiKeyHeader) || ["host", "content-length", "connection", "transfer-encoding", "cookie", "proxy-authorization"].includes(headerName)) {
    return { error: "Choose a valid, non-reserved custom API key header name." };
  }
  if (config.apiKeyPrefix.length > 40 || /[\r\n]/.test(config.apiKeyPrefix)) return { error: "The custom API key prefix must be 40 characters or fewer and cannot contain line breaks." };
  if (!config.urlTemplate) return { config };
  if (config.urlTemplate.length > 2048 || !config.urlTemplate.includes("{id}") || /\{(?!id\}|currency\})[^}]*\}/.test(config.urlTemplate)) {
    return { error: "Custom URL must be at most 2,048 characters and include {id}; only {id} and {currency} placeholders are supported." };
  }
  try {
    const templateUrl = new URL(config.urlTemplate.replaceAll("{id}", "asset-id").replaceAll("{currency}", "usd"));
    if (templateUrl.protocol !== "https:" || templateUrl.port && templateUrl.port !== "443" || templateUrl.username || templateUrl.password || templateUrl.hash) {
      return { error: "Custom market endpoints must use HTTPS on port 443, without credentials or URL fragments." };
    }
  } catch {
    return { error: "Enter a valid HTTPS custom market URL template." };
  }
  for (const path of [config.pricePath, config.change24hPath, config.marketCapPath, config.volume24hPath, config.asOfPath]) {
    if (path.length > 160 || (path && !/^[A-Za-z0-9_$.[\]-]+$/.test(path)) || path.split(".").some((part) => ["__proto__", "prototype", "constructor"].includes(part))) {
      return { error: "JSON field paths must be dotted property names (for example, data.price) and cannot access prototype properties." };
    }
  }
  if (!config.pricePath) return { error: "A JSON field path for the numeric price is required for the custom provider." };
  return { config };
}

export function validateCoinGeckoConfig(value: unknown): { config?: CoinGeckoConfig; error?: string } {
  if (!value || typeof value !== "object" || Array.isArray(value) || !Array.isArray((value as Record<string, unknown>).assets)) {
    return { error: "Market data must contain an assets array." };
  }
  const rawAssets = (value as { assets: unknown[] }).assets;
  if (rawAssets.length > MAX_ASSETS) return { error: `Add no more than ${MAX_ASSETS} assets.` };
  const seen = new Set<string>();
  const assets: CoinGeckoAssetConfig[] = [];
  for (const raw of rawAssets) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { error: "Each market mapping must be an object." };
    const item = raw as Record<string, unknown>;
    const assetKey = normalizeAssetKey(item.assetKey);
    const name = typeof item.name === "string" ? item.name.trim() : "";
    const symbol = typeof item.symbol === "string" ? item.symbol.trim() : "";
    const provider = item.provider === undefined ? "coingecko" : item.provider;
    const coinGeckoId = typeof item.coinGeckoId === "string" ? item.coinGeckoId.trim().toLowerCase() : "";
    const vsCurrency = typeof item.vsCurrency === "string" ? item.vsCurrency.trim().toLowerCase() : "";
    if (!assetKey) return { error: "Use a contract address, native:<symbol>, or symbol:<symbol> as the asset key." };
    if (seen.has(assetKey)) return { error: `The asset key ${assetKey} is listed more than once.` };
    if (!name || name.length > 60) return { error: "Each asset needs a name between 1 and 60 characters." };
    if (!/^[A-Za-z0-9._-]{1,20}$/.test(symbol)) return { error: "Symbols must be 1–20 letters, numbers, dots, underscores, or hyphens." };
    if (provider !== "coingecko" && provider !== "coinmarketcap" && provider !== "custom") return { error: "Choose CoinGecko, CoinMarketCap, or the custom API provider." };
    if (provider === "coingecko" && !/^[a-z0-9](?:[a-z0-9-]{0,118}[a-z0-9])?$/.test(coinGeckoId)) return { error: "Enter a valid CoinGecko coin ID (for example, bitcoin)." };
    if (provider === "coinmarketcap" && !/^\d{1,20}$/.test(coinGeckoId)) return { error: "Enter a numeric CoinMarketCap cryptocurrency ID." };
    if (provider === "custom" && !/^[A-Za-z0-9._:-]{1,120}$/.test(coinGeckoId)) return { error: "Custom provider IDs must be 1–120 letters, numbers, dots, underscores, colons, or hyphens." };
    if (!/^[a-z]{3}$/.test(vsCurrency)) return { error: "Enter a valid three-letter quote currency such as usd." };
    seen.add(assetKey);
    assets.push({ assetKey, name, symbol, coinGeckoId, provider: provider as MarketProvider, vsCurrency });
  }
  const customResult = validateCustomApi((value as Record<string, unknown>).customApi);
  if (!customResult.config) return { error: customResult.error };
  if (assets.some((asset) => asset.provider === "custom") && !customResult.config.urlTemplate) return { error: "Configure the custom API endpoint before mapping assets to it." };
  return { config: { assets, customApi: customResult.config } };
}

async function readConfig(): Promise<CoinGeckoConfig> {
  const [setting] = await db.select({ value: systemSettingsTable.value })
    .from(systemSettingsTable).where(eq(systemSettingsTable.key, CONFIG_KEY)).limit(1);
  if (!setting) return { assets: [], customApi: EMPTY_CUSTOM_API };
  const parsed = JSON.parse(setting.value) as unknown;
  const result = validateCoinGeckoConfig(parsed);
  if (!result.config) throw new Error("Stored market-data configuration is invalid.");
  return result.config;
}

function readCache<T>(key: string): T | undefined {
  const entry = cache.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    cache.delete(key);
    return undefined;
  }
  return entry.value as T;
}
function writeCache(key: string, value: unknown, ttlMs: number) {
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
  cache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

async function coinGeckoRequest<T>(path: string): Promise<T> {
  const apiKey = process.env.COINGECKO_API_KEY?.trim();
  if (!apiKey) throw Object.assign(new Error("CoinGecko is not connected. Add COINGECKO_API_KEY to the API server environment to enable live market data."), { statusCode: 503 });
  const response = await fetch(`${API_BASE}${path}`, {
    headers: { "x-cg-demo-api-key": apiKey, Accept: "application/json" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    const statusCode = response.status === 429 ? 503 : 502;
    throw Object.assign(new Error(response.status === 429
      ? "CoinGecko rate limit reached. Try again shortly."
      : `CoinGecko market data request failed (HTTP ${response.status}).`), { statusCode });
  }
  return response.json() as Promise<T>;
}

function isPrivateAddress(address: string): boolean {
  const normalized = address.toLowerCase();
  if (isIP(normalized) === 4) {
    const octets = normalized.split(".").map(Number);
    const [a, b] = octets;
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && (b === 0 || b === 168 || (b === 88 && octets[2] === 99) || (b === 0 && octets[2] === 2)))
      || (a === 198 && (b === 18 || b === 19 || b === 51 && octets[2] === 100))
      || (a === 203 && b === 0 && octets[2] === 113) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  if (isIP(normalized) === 6) {
    if (normalized === "::" || normalized === "::1" || normalized.startsWith("fc") || normalized.startsWith("fd")
      || normalized.startsWith("fe8") || normalized.startsWith("fe9") || normalized.startsWith("fea")
      || normalized.startsWith("feb") || normalized.startsWith("ff")) return true;
    const mapped = normalized.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    return mapped ? isPrivateAddress(mapped[1]) : false;
  }
  return true;
}

function jsonPath(value: unknown, path: string): unknown {
  return path.split(".").filter(Boolean).reduce<unknown>((current, key) => {
    if (!current || typeof current !== "object") return undefined;
    return (current as Record<string, unknown>)[key];
  }, value);
}

async function customMarketRequest(url: URL, customApi: CustomMarketApiConfig): Promise<unknown> {
  const hostname = url.hostname.toLowerCase();
  if (isIP(hostname) || hostname === "localhost" || /\.(local|internal|lan|home|test|invalid|localhost)$/.test(hostname)) {
    throw Object.assign(new Error("Custom market URLs must use a public DNS hostname."), { statusCode: 400 });
  }
  const addresses = await lookup(hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(({ address }) => isPrivateAddress(address))) {
    throw Object.assign(new Error("Custom market host resolved to a private or reserved network address."), { statusCode: 400 });
  }
  const destination = addresses[0];
  const apiKey = process.env.CUSTOM_MARKET_API_KEY?.trim();
  const body = await new Promise<string>((resolve, reject) => {
    const request = httpsRequest({
      hostname: destination.address,
      family: destination.family,
      port: 443,
      path: `${url.pathname}${url.search}`,
      method: "GET",
      servername: hostname,
      headers: { Host: url.host, Accept: "application/json", ...(apiKey ? { [customApi.apiKeyHeader]: `${customApi.apiKeyPrefix}${apiKey}` } : {}) },
    }, (response) => {
      if (!response.statusCode || response.statusCode < 200 || response.statusCode >= 300) {
        response.resume();
        reject(Object.assign(new Error(`Custom market API returned HTTP ${response.statusCode || "unknown"}.`), { statusCode: response.statusCode === 429 ? 503 : 502 }));
        return;
      }
      const chunks: Buffer[] = [];
      let bytes = 0;
      response.on("data", (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > 1_000_000) request.destroy(new Error("Custom market API response exceeded 1 MB."));
        else chunks.push(chunk);
      });
      response.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    });
    request.setTimeout(10_000, () => request.destroy(new Error("Custom market API request timed out.")));
    request.on("error", reject);
    request.end();
  });
  try {
    return JSON.parse(body) as unknown;
  } catch {
    throw Object.assign(new Error("Custom market API must return a JSON response."), { statusCode: 502 });
  }
}

async function readCustomMarket(asset: CoinGeckoAssetConfig, config: CoinGeckoConfig): Promise<Record<string, unknown>> {
  const urlText = config.customApi.urlTemplate.replaceAll("{id}", encodeURIComponent(asset.coinGeckoId)).replaceAll("{currency}", encodeURIComponent(asset.vsCurrency));
  const url = new URL(urlText);
  const payload = await customMarketRequest(url, config.customApi);
  const numeric = (path: string) => {
    const value = jsonPath(payload, path);
    if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return null;
    const parsed = typeof value === "number" ? value : Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  };
  const dateValue = jsonPath(payload, config.customApi.asOfPath);
  return {
    current_price: numeric(config.customApi.pricePath),
    price_change_percentage_24h: numeric(config.customApi.change24hPath),
    market_cap: numeric(config.customApi.marketCapPath),
    total_volume: numeric(config.customApi.volume24hPath),
    last_updated: typeof dateValue === "string" ? dateValue : undefined,
  };
}

async function readMarketForAsset(asset: CoinGeckoAssetConfig, config: CoinGeckoConfig): Promise<Record<string, unknown>> {
  if (asset.provider === "custom") return readCustomMarket(asset, config);
  if (asset.provider === "coinmarketcap") {
    const apiKey = process.env.COINMARKETCAP_API_KEY?.trim();
    if (!apiKey) throw Object.assign(new Error("CoinMarketCap is not connected. Add COINMARKETCAP_API_KEY to the API server environment."), { statusCode: 503 });
    const query = new URLSearchParams({ id: asset.coinGeckoId, convert: asset.vsCurrency.toUpperCase() });
    const response = await fetch(`https://pro-api.coinmarketcap.com/v1/cryptocurrency/quotes/latest?${query}`, {
      headers: { "X-CMC_PRO_API_KEY": apiKey, Accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw Object.assign(new Error(response.status === 429 ? "CoinMarketCap rate limit reached. Try again shortly." : `CoinMarketCap request failed (HTTP ${response.status}).`), { statusCode: response.status === 429 ? 503 : 502 });
    const payload = await response.json() as { data?: Record<string, { quote?: Record<string, Record<string, unknown>> }> };
    const quote = payload.data?.[asset.coinGeckoId]?.quote?.[asset.vsCurrency.toUpperCase()];
    if (!quote) throw Object.assign(new Error(`CoinMarketCap returned no quote for ID ${asset.coinGeckoId}.`), { statusCode: 404 });
    return { current_price: quote.price, price_change_percentage_24h: quote.percent_change_24h, market_cap: quote.market_cap, total_volume: quote.volume_24h, last_updated: quote.last_updated };
  }
  const query = new URLSearchParams({ vs_currency: asset.vsCurrency, ids: asset.coinGeckoId, price_change_percentage: "24h" });
  const rows = await coinGeckoRequest<Array<Record<string, unknown>>>(`/coins/markets?${query}`);
  const market = rows.find((row) => row.id === asset.coinGeckoId);
  if (!market) throw Object.assign(new Error(`CoinGecko returned no market listing for ${asset.coinGeckoId}.`), { statusCode: 404 });
  return market;
}

function findAsset(config: CoinGeckoConfig, key: unknown): CoinGeckoAssetConfig | undefined {
  const normalized = normalizeAssetKey(key);
  return normalized ? config.assets.find((asset) => asset.assetKey === normalized) : undefined;
}

function credentialStatus() {
  return {
    coingecko: Boolean(process.env.COINGECKO_API_KEY?.trim()),
    coinmarketcap: Boolean(process.env.COINMARKETCAP_API_KEY?.trim()),
    custom: Boolean(process.env.CUSTOM_MARKET_API_KEY?.trim()),
  };
}

router.get("/coingecko/config", requireFeatureEnabled(["market-data", "swap"]), async (req, res) => {
  try {
    const config = await readConfig();
    res.setHeader("Cache-Control", "public, max-age=60, stale-while-revalidate=60");
    res.json({ ...config, apiKeyConfigured: credentialStatus().coingecko, credentialStatus: credentialStatus() });
  } catch (error) {
    req.log.error({ err: error }, "Read public market configuration error");
    res.status(500).json({ error: "Could not load market-data mappings." });
  }
});

router.get("/coingecko/config/admin", requireAdmin, async (req, res) => {
  try {
    res.setHeader("Cache-Control", "no-store");
    res.json({ ...(await readConfig()), apiKeyConfigured: credentialStatus().coingecko, credentialStatus: credentialStatus() });
  } catch (error) {
    req.log.error({ err: error }, "Read admin market configuration error");
    res.status(500).json({ error: "Could not load market settings." });
  }
});

router.put("/coingecko/config", requireAdmin, async (req: AdminRequest, res) => {
  const result = validateCoinGeckoConfig(req.body);
  if (!result.config) {
    res.status(400).json({ error: result.error || "Invalid CoinGecko settings." });
    return;
  }
  try {
    const now = new Date();
    const value = JSON.stringify(result.config);
    await db.insert(systemSettingsTable).values({ key: CONFIG_KEY, value, updatedAt: now, updatedBy: req.admin!.walletAddress })
      .onConflictDoUpdate({ target: systemSettingsTable.key, set: { value, updatedAt: now, updatedBy: req.admin!.walletAddress } });
    for (const key of cache.keys()) cache.delete(key);
    req.log.info({ assetCount: result.config.assets.length, by: req.admin!.walletAddress }, "CoinGecko market mappings updated");
    res.setHeader("Cache-Control", "no-store");
    res.json({ ...result.config, apiKeyConfigured: credentialStatus().coingecko, credentialStatus: credentialStatus() });
  } catch (error) {
    req.log.error({ err: error }, "Save CoinGecko settings error");
    res.status(500).json({ error: "Could not save CoinGecko settings." });
  }
});

router.get("/coingecko/market", async (req, res) => {
  try {
    const config = await readConfig();
    const asset = findAsset(config, req.query.assetKey);
    if (!asset) {
      res.status(404).json({ error: "No market-data mapping is configured for this asset." });
      return;
    }
    const cacheKey = `market:${asset.provider}:${asset.coinGeckoId}:${asset.vsCurrency}`;
    let market = readCache<Record<string, unknown>>(cacheKey);
    if (!market) {
      market = await readMarketForAsset(asset, config);
      writeCache(cacheKey, market, MARKET_TTL_MS);
    }
    const numberOrNull = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : null;
    const price = numberOrNull(market.current_price);
    if (price === null) throw Object.assign(new Error("The selected provider returned no valid numeric price."), { statusCode: 502 });
    res.setHeader("Cache-Control", "public, max-age=30, stale-while-revalidate=30");
    res.json({
      assetKey: asset.assetKey,
      provider: asset.provider,
      coinGeckoId: asset.coinGeckoId,
      name: asset.name,
      symbol: asset.symbol,
      currency: asset.vsCurrency.toUpperCase(),
      price,
      change24h: numberOrNull(market.price_change_percentage_24h),
      marketCap: numberOrNull(market.market_cap),
      volume24h: numberOrNull(market.total_volume),
      asOf: typeof market.last_updated === "string" ? market.last_updated : new Date().toISOString(),
    });
  } catch (error) {
    const statusCode = typeof error === "object" && error && "statusCode" in error && typeof error.statusCode === "number" ? error.statusCode : 502;
    req.log.warn({ err: error, assetKey: req.query.assetKey }, "Market-data request unavailable");
    res.status(statusCode).json({ error: error instanceof Error ? error.message : "Market data is unavailable." });
  }
});

router.get("/coingecko/history", async (req, res) => {
  const range = typeof req.query.range === "string" && req.query.range in HISTORY_DAYS ? req.query.range as HistoryRange : "24h";
  try {
    const asset = findAsset(await readConfig(), req.query.assetKey);
    if (!asset) {
      res.status(404).json({ error: "No market-data mapping is configured for this asset." });
      return;
    }
    if (asset.provider !== "coingecko") {
      res.status(501).json({ error: "Historical chart data is currently available only for CoinGecko mappings." });
      return;
    }
    const cacheKey = `history:${asset.coinGeckoId}:${asset.vsCurrency}:${range}`;
    let chart = readCache<{ prices?: unknown }>(cacheKey);
    if (!chart) {
      const query = new URLSearchParams({ vs_currency: asset.vsCurrency, days: HISTORY_DAYS[range] });
      const response = await coinGeckoRequest<{ prices?: unknown }>(`/coins/${encodeURIComponent(asset.coinGeckoId)}/market_chart?${query}`);
      chart = response;
      writeCache(cacheKey, chart, HISTORY_TTL_MS);
    }
    if (!Array.isArray(chart.prices)) throw new Error("CoinGecko returned invalid historical price data.");
    const points = chart.prices.flatMap((point) => {
      if (!Array.isArray(point) || typeof point[0] !== "number" || typeof point[1] !== "number" || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) return [];
      return [{ timestamp: new Date(point[0]).toISOString(), price: point[1] }];
    });
    res.setHeader("Cache-Control", "public, max-age=120, stale-while-revalidate=120");
    res.json({
      pair: `${asset.symbol}/${asset.vsCurrency.toUpperCase()}`,
      priceUnit: asset.vsCurrency.toUpperCase(),
      coinGeckoId: asset.coinGeckoId,
      points,
      asOf: points.at(-1)?.timestamp ?? null,
      historyLimit: "CoinGecko Demo API history is limited to the latest 365 days.",
    });
  } catch (error) {
    const statusCode = typeof error === "object" && error && "statusCode" in error && typeof error.statusCode === "number" ? error.statusCode : 502;
    req.log.warn({ err: error, assetKey: req.query.assetKey, range }, "CoinGecko history request unavailable");
    res.status(statusCode).json({ error: error instanceof Error ? error.message : "CoinGecko history is unavailable." });
  }
});

export default router;
