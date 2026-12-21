import { getStoredToken } from "./featureGateApi";
import { API_BASE_URL } from "./apiBase";

export interface GydCollateralDraftInput {
  tokenAddress: string;
  tokenDecimals: string;
  tokenSourceUrl: string;
  feedAddress: string;
  feedDecimals: string;
  feedMaxAgeSeconds: string;
  feedSourceUrl: string;
  timelockAddress: string;
  emergencyPauserAddress: string;
  haircutBps: string;
  allocationBps: string;
  maxDeposit: string;
  maxMint: string;
  auditUrl: string;
  custodyPolicyUrl: string;
  redemptionPolicyUrl: string;
}

export interface GydCollateralDraft extends GydCollateralDraftInput {
  chainId: 198282;
  status: "draft";
  updatedAt: string | null;
}

async function request(method: "GET" | "PUT", body?: GydCollateralDraftInput): Promise<GydCollateralDraft> {
  const token = getStoredToken();
  const response = await fetch(`${API_BASE_URL}/system/gyd-collateral-draft`, {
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

  return response.json() as Promise<GydCollateralDraft>;
}

export function fetchGydCollateralDraft(): Promise<GydCollateralDraft> {
  return request("GET");
}

export function saveGydCollateralDraft(draft: GydCollateralDraftInput): Promise<GydCollateralDraft> {
  return request("PUT", draft);
}
