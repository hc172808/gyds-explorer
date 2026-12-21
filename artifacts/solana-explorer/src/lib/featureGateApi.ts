/**
 * Feature Gate API client
 * Handles communication with the Feature Gate Service
 */

import { API_BASE_URL } from "./apiBase";
export { API_BASE_URL } from "./apiBase";

const API_BASE = API_BASE_URL;

const TOKEN_KEY = "gyds-admin-token";

export class ApiUnreachableError extends Error {
  constructor(message?: string) {
    super(
      message ||
        `API server unreachable. Make sure the GYDS API service is running and reachable at ${API_BASE}.`,
    );
    this.name = "ApiUnreachableError";
  }
}

export function isApiUnreachable(err: unknown): boolean {
  return err instanceof ApiUnreachableError || (err instanceof Error && err.name === "ApiUnreachableError");
}

export interface ApiHealth {
  status: "healthy" | "unhealthy";
  database?: string;
  uptime?: number;
  latencyMs?: number;
  timestamp?: string;
  error?: string;
}

/** Probe GET /api/health. Throws ApiUnreachableError when the server cannot be reached. */
export async function checkApiHealth(timeoutMs = 6000): Promise<ApiHealth> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/health`, { signal: AbortSignal.timeout(timeoutMs) });
  } catch {
    throw new ApiUnreachableError();
  }
  let body: ApiHealth | null = null;
  try {
    body = (await res.json()) as ApiHealth;
  } catch {
    body = null;
  }
  if (!res.ok) {
    return body ?? { status: "unhealthy", error: `HTTP ${res.status}` };
  }
  return body ?? { status: "healthy" };
}

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string) {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearStoredToken() {
  localStorage.removeItem(TOKEN_KEY);
}

function authHeaders(): HeadersInit {
  const token = getStoredToken();
  return token ? { Authorization: `Bearer ${token}`, "Content-Type": "application/json" } : { "Content-Type": "application/json" };
}

async function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(`${API_BASE}${path}`, init);
  } catch {
    throw new ApiUnreachableError();
  }
}

async function parseError(res: Response, fallback: string): Promise<string> {
  try {
    const body = await res.json();
    return (body && (body as { error?: string }).error) || fallback;
  } catch {
    return `${fallback} (HTTP ${res.status})`;
  }
}

// ─── Auth ─────────────────────────────────────────────────────────

export async function requestNonce(walletAddress: string): Promise<{ nonce: string; message: string }> {
  const res = await apiFetch(`/auth/nonce`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ walletAddress }),
  });
  if (!res.ok) throw new Error(await parseError(res, "Failed to request nonce"));
  return res.json();
}

export async function verifySignature(walletAddress: string, signature: string): Promise<{
  token: string;
  walletAddress: string;
  label: string | null;
  role: "founder" | "admin";
}> {
  const res = await apiFetch(`/auth/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ walletAddress, signature }),
  });
  if (!res.ok) throw new Error(await parseError(res, "Verification failed"));
  return res.json();
}

export async function getAdminInfo(): Promise<{ walletAddress: string; label: string; role: string } | null> {
  const token = getStoredToken();
  if (!token) return null;
  try {
    const res = await apiFetch(`/auth/me`, { headers: authHeaders() });
    if (!res.ok) {
      clearStoredToken();
      return null;
    }
    return res.json();
  } catch {
    return null;
  }
}

// ─── Feature Gates ────────────────────────────────────────────────

export interface FeatureGate {
  id: string;
  name: string;
  description: string;
  status: boolean;
  updated_at?: string;
}

export async function fetchFeatureGates(): Promise<FeatureGate[]> {
  const res = await apiFetch(`/feature-gates/admin`, { headers: authHeaders() });
  if (!res.ok) throw new Error(await parseError(res, "Failed to fetch feature gates"));
  return res.json();
}

export async function fetchEnabledFeatureIds(): Promise<string[]> {
  const res = await apiFetch(`/feature-gates`);
  if (!res.ok) throw new Error(await parseError(res, "Feature availability could not be verified"));
  const body = await res.json() as { enabledFeatureIds?: unknown };
  if (!Array.isArray(body.enabledFeatureIds) || !body.enabledFeatureIds.every((id) => typeof id === "string")) {
    throw new Error("Feature availability response is invalid");
  }
  return body.enabledFeatureIds;
}

export async function toggleFeatureGate(id: string, status: boolean): Promise<FeatureGate> {
  const res = await apiFetch(`/feature-gates/${id}`, {
    method: "PUT",
    headers: authHeaders(),
    body: JSON.stringify({ status }),
  });
  if (!res.ok) throw new Error(await parseError(res, "Failed to update feature gate"));
  return res.json();
}
