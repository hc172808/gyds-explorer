import { API_BASE_URL, getStoredToken } from "@/lib/featureGateApi";

export type GydReserveMonitorStatus = "not-configured" | "awaiting-rpc" | "available" | "unavailable";

export interface GydReserveWalletObservation {
  address: string;
  balance: string | null;
}

export interface GydReserveMonitorData {
  status: GydReserveMonitorStatus;
  chainId: 1;
  tokenAddress: string;
  tokenDecimals: 6;
  wallets: GydReserveWalletObservation[];
  totalBalance: string | null;
  finalizedBlock: {
    number: number;
    hash: string;
    timestamp: string;
  } | null;
  observedAt: string | null;
  updatedAt: string | null;
  notice: string | null;
}

async function request(method: "GET" | "PUT", wallets?: string[]): Promise<GydReserveMonitorData> {
  const token = getStoredToken();
  const response = await fetch(`${API_BASE_URL}/system/gyd-ethereum-reserve`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(wallets ? { "Content-Type": "application/json" } : {}),
    },
    ...(wallets ? { body: JSON.stringify({ wallets }) } : {}),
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

  return response.json() as Promise<GydReserveMonitorData>;
}

export function fetchGydReserveMonitor(): Promise<GydReserveMonitorData> {
  return request("GET");
}

export function saveGydReserveWallets(wallets: string[]): Promise<GydReserveMonitorData> {
  return request("PUT", wallets);
}
