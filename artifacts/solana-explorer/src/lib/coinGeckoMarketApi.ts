import { API_BASE_URL } from "@/lib/apiBase";
import { getStoredToken } from "@/lib/featureGateApi";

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
export interface CoinGeckoConfig {
  assets: CoinGeckoAssetConfig[];
  customApi: CustomMarketApiConfig;
  apiKeyConfigured?: boolean;
  credentialStatus?: { coingecko: boolean; coinmarketcap: boolean; custom: boolean };
}
export interface CoinGeckoMarketData {
  assetKey: string;
  provider: MarketProvider;
  coinGeckoId: string;
  name: string;
  symbol: string;
  currency: string;
  price: number | null;
  change24h: number | null;
  marketCap: number | null;
  volume24h: number | null;
  asOf: string;
}
export interface CoinGeckoHistory {
  pair: string;
  priceUnit: string;
  coinGeckoId: string;
  points: Array<{ timestamp: string; price: number }>;
  asOf: string | null;
  historyLimit: string;
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, options);
  type ApiResponse = Record<string, unknown> & { error?: string };
  let payload: ApiResponse | null = null;
  try {
    payload = await response.json() as ApiResponse;
  } catch {
    payload = null;
  }
  if (!response.ok) throw new Error(payload?.error || `Market-data API responded with HTTP ${response.status}.`);
  if (!payload) throw new Error("Market-data API returned an invalid response.");
  return payload as T;
}

function adminHeaders(body?: unknown): HeadersInit {
  const token = getStoredToken();
  return {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(body ? { "Content-Type": "application/json" } : {}),
  };
}

export function fetchCoinGeckoConfig(): Promise<CoinGeckoConfig> {
  return request<CoinGeckoConfig>("/coingecko/config", { cache: "no-store" });
}

export function fetchCoinGeckoAdminConfig(): Promise<CoinGeckoConfig> {
  return request<CoinGeckoConfig>("/coingecko/config/admin", { headers: adminHeaders(), cache: "no-store" });
}

export function saveCoinGeckoConfig(assets: CoinGeckoAssetConfig[], customApi?: CustomMarketApiConfig): Promise<CoinGeckoConfig> {
  const body = { assets, ...(customApi ? { customApi } : {}) };
  return request<CoinGeckoConfig>("/coingecko/config", {
    method: "PUT",
    headers: adminHeaders(body),
    body: JSON.stringify(body),
  });
}

export function fetchCoinGeckoMarket(assetKey: string): Promise<CoinGeckoMarketData> {
  const query = new URLSearchParams({ assetKey });
  return request<CoinGeckoMarketData>(`/coingecko/market?${query}`);
}

export function fetchCoinGeckoHistory(assetKey: string, range: string): Promise<CoinGeckoHistory> {
  const query = new URLSearchParams({ assetKey, range });
  return request<CoinGeckoHistory>(`/coingecko/history?${query}`);
}
