import { getStoredToken } from "./featureGateApi";
import { API_BASE_URL } from "./apiBase";

export const API_BASE = API_BASE_URL;

export interface GenesisSupply {
  network: "mainnet" | "testnet";
  chainId: number;
  decimals: number;
  rawSupply: string;
}

export async function fetchGenesisSupply(network: "mainnet" | "testnet"): Promise<GenesisSupply> {
  const response = await fetch(`${API_BASE}/network-supply?network=${network}`, { cache: "no-store" });
  if (!response.ok) throw new Error(await parseError(response, "Genesis supply is unavailable from the node API"));
  return response.json();
}

export interface WalletRpcSettings {
  network: "mainnet" | "testnet";
  rpcUrls: string[];
}

export async function fetchWalletRpcSettings(network: "mainnet" | "testnet"): Promise<WalletRpcSettings> {
  const response = await fetch(`${API_BASE}/system/wallet-rpc?network=${network}`, { cache: "no-store" });
  if (!response.ok) throw new Error(await parseError(response, "Could not load admin wallet RPC settings"));
  return response.json();
}

export async function saveWalletRpcSettings(input: WalletRpcSettings): Promise<WalletRpcSettings> {
  const response = await fetch(`${API_BASE}/system/wallet-rpc`, {
    method: "PUT", headers: authHeaders(), body: JSON.stringify(input),
  });
  if (!response.ok) throw new Error(await parseError(response, "Could not save admin wallet RPC settings"));
  return response.json();
}

export type AdditionalNetworkRpcFamily = "evm" | "solana" | "other";

export interface AdditionalNetworkRpcSetting {
  id: string;
  name: string;
  family: AdditionalNetworkRpcFamily;
  networkId: string;
  rpcUrls: string[];
}

export async function fetchAdditionalNetworkRpcSettings(): Promise<AdditionalNetworkRpcSetting[]> {
  const response = await fetch(`${API_BASE}/system/additional-network-rpc`, { cache: "no-store" });
  if (!response.ok) throw new Error(await parseError(response, "Could not load additional network RPC settings"));
  const result = await response.json() as { networks: AdditionalNetworkRpcSetting[] };
  return result.networks;
}

export async function saveAdditionalNetworkRpcSettings(networks: AdditionalNetworkRpcSetting[]): Promise<AdditionalNetworkRpcSetting[]> {
  const response = await fetch(`${API_BASE}/system/additional-network-rpc`, {
    method: "PUT", headers: authHeaders(), body: JSON.stringify({ networks }),
  });
  if (!response.ok) throw new Error(await parseError(response, "Could not save additional network RPC settings"));
  const result = await response.json() as { networks: AdditionalNetworkRpcSetting[] };
  return result.networks;
}


export type NetworkNodeType = "main" | "full" | "lite" | "rpc" | "boost" | "validator" | "boot";

export interface NetworkNode {
  id: number;
  name: string;
  type: NetworkNodeType;
  rpcUrl: string;
  /** Present only in authenticated admin responses. */
  enode?: string | null;
  status: string;
  isActive: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface PublicNetworkNode {
  id: number;
  name: string;
  type: NetworkNodeType;
  status: string;
  isActive: boolean;
}

export interface RuntimeNodeSettings {
  primaryRpc: string;
  boostnodeRpc: string;
  bootnodeEnode: string;
  connectionMode: "auto" | "server" | "remote";
}

export interface CoinSetting {
  symbol: string;
  name: string;
  decimals: number;
  contractAddress: string | null;
  logoUrl: string | null;
  description: string;
}

function authHeaders(): HeadersInit {
  const token = getStoredToken();
  return token
    ? { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }
    : { "Content-Type": "application/json" };
}

async function parseError(response: Response, fallback: string) {
  try {
    const body = await response.json() as { error?: string };
    return body.error || fallback;
  } catch {
    return fallback;
  }
}

export async function fetchNetworkNodes(): Promise<PublicNetworkNode[]> {
  const response = await fetch(`${API_BASE}/nodes`);
  if (!response.ok) throw new Error(await parseError(response, "Failed to load network nodes"));
  return response.json();
}

export async function fetchAdminNetworkNodes(): Promise<NetworkNode[]> {
  const response = await fetch(`${API_BASE}/nodes/admin`, { headers: authHeaders() });
  if (!response.ok) throw new Error(await parseError(response, "Failed to load network nodes"));
  return response.json();
}

export interface AdminNodeHealth {
  id: number;
  connected: boolean;
  chainId: number | null;
  blockNumber: number | null;
  syncing: boolean | null;
  syncCurrentBlock: number | null;
  syncHighestBlock: number | null;
  peerCount: number | null;
  enode: string | null;
  ip: string | null;
  error: string | null;
  checkedAt: string;
}

export async function fetchAdminNetworkNodeHealth(): Promise<AdminNodeHealth[]> {
  const response = await fetch(`${API_BASE}/nodes/admin/health`, { headers: authHeaders(), cache: "no-store" });
  if (!response.ok) throw new Error(await parseError(response, "Failed to load live node health"));
  return response.json();
}

export async function fetchRuntimeNodeSettings(): Promise<RuntimeNodeSettings> {
  const response = await fetch(`${API_BASE}/nodes/runtime-settings`, { headers: authHeaders() });
  if (!response.ok) throw new Error(await parseError(response, "Failed to load runtime node settings"));
  return response.json();
}

export async function pingNetworkNode(rpcUrl: string): Promise<{ ok: boolean; blockNumber?: number; chainId?: number; latencyMs?: number; error?: string }> {
  try {
    const response = await fetch(`${API_BASE}/nodes/ping`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ rpcUrl }),
      signal: AbortSignal.timeout(6000),
    });
    const result = await response.json() as { ok?: boolean; blockNumber?: number; chainId?: number; error?: string };
    if (!response.ok) return { ok: false, error: result.error || `HTTP ${response.status}` };
    return { ok: Boolean(result.ok), blockNumber: result.blockNumber, chainId: result.chainId, error: result.error };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "RPC unreachable" };
  }
}

export async function saveRuntimeNodeSettings(input: {
  primaryRpc: string;
  boostnodeRpc: string;
  bootnodeEnode: string;
}) {
  const response = await fetch(`${API_BASE}/nodes/runtime-settings`, {
    method: "PUT",
    headers: authHeaders(),
    body: JSON.stringify(input),
  });
  if (!response.ok) throw new Error(await parseError(response, "Failed to save runtime node settings"));
  return response.json() as Promise<{ success: boolean }>;
}

export function proxyRpcUrl(nodeId?: number, network?: "mainnet" | "testnet"): string {
  const query = new URLSearchParams();
  if (nodeId) query.set("nodeId", String(nodeId));
  if (network) query.set("network", network);
  const suffix = query.size > 0 ? `?${query.toString()}` : "";
  return new URL(`${API_BASE}/rpc${suffix}`, window.location.origin).toString();
}

export async function createNetworkNode(input: Omit<NetworkNode, "id" | "createdAt" | "updatedAt">) {
  const response = await fetch(`${API_BASE}/nodes`, {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify(input),
  });
  if (!response.ok) throw new Error(await parseError(response, "Failed to add node"));
  return response.json() as Promise<NetworkNode>;
}

export async function updateNetworkNode(id: number, input: Partial<Omit<NetworkNode, "id" | "createdAt" | "updatedAt">>) {
  const response = await fetch(`${API_BASE}/nodes/${id}`, {
    method: "PUT",
    headers: authHeaders(),
    body: JSON.stringify(input),
  });
  if (!response.ok) throw new Error(await parseError(response, "Failed to update node"));
  return response.json() as Promise<NetworkNode>;
}

export async function toggleNetworkNode(id: number, isActive: boolean) {
  const response = await fetch(`${API_BASE}/nodes/${id}/toggle`, {
    method: "PUT",
    headers: authHeaders(),
    body: JSON.stringify({ isActive }),
  });
  if (!response.ok) throw new Error(await parseError(response, "Failed to update node connection"));
  return response.json() as Promise<NetworkNode>;
}

export async function deleteNetworkNode(id: number) {
  const response = await fetch(`${API_BASE}/nodes/${id}`, {
    method: "DELETE",
    headers: authHeaders(),
  });
  if (!response.ok) throw new Error(await parseError(response, "Failed to remove node"));
}

export async function fetchCoinSettings(): Promise<CoinSetting[]> {
  const response = await fetch(`${API_BASE}/coin-settings`);
  if (!response.ok) throw new Error(await parseError(response, "Failed to load coin settings"));
  return response.json();
}

export async function updateCoinSetting(symbol: string, input: Omit<CoinSetting, "symbol">) {
  const response = await fetch(`${API_BASE}/coin-settings/${encodeURIComponent(symbol)}`, {
    method: "PUT",
    headers: authHeaders(),
    body: JSON.stringify(input),
  });
  if (!response.ok) throw new Error(await parseError(response, "Failed to save coin settings"));
  return response.json() as Promise<CoinSetting>;
}
