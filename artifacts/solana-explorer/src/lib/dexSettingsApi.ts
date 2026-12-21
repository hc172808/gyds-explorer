import { getStoredToken } from "./featureGateApi";
import { API_BASE_URL } from "./apiBase";

export interface MainnetDexToken {
  address: string;
  symbol: string;
  decimals: number;
}

export interface MainnetDexConfig {
  chainId: 198282;
  enabled: boolean;
  routerAddress: string;
  routerAbi: unknown[];
  wrappedNativeAddress: string;
  tokens: MainnetDexToken[];
}

export interface TestnetFaucetConfig {
  nativeAmount: string;
}

async function request<T>(path: string, method: "GET" | "PUT", body?: unknown): Promise<T> {
  const token = getStoredToken();
  const response = await fetch(`${API_BASE_URL}/system/${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    cache: "no-store",
  });
  if (!response.ok) {
    let message = `Request failed (HTTP ${response.status})`;
    try {
      const payload = await response.json() as { error?: string };
      message = payload.error || message;
    } catch {
      // Keep the HTTP status message when the server did not return JSON.
    }
    throw new Error(message);
  }
  return response.json() as Promise<T>;
}

export function fetchMainnetDexConfig() {
  return request<MainnetDexConfig>("mainnet-dex", "GET");
}

export function saveMainnetDexConfig(config: MainnetDexConfig) {
  return request<MainnetDexConfig>("mainnet-dex", "PUT", config);
}

export function fetchTestnetFaucetConfig() {
  return request<TestnetFaucetConfig>("testnet-faucet", "GET");
}

export function saveTestnetFaucetConfig(nativeAmount: string) {
  return request<TestnetFaucetConfig>("testnet-faucet", "PUT", { nativeAmount });
}
