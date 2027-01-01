import { existsSync } from "node:fs";
import { formatUnits, Interface, isAddress, parseUnits, type InterfaceAbi } from "ethers";
import { Router, type Request } from "express";
import { db } from "@workspace/db";
import { systemSettingsTable } from "@workspace/db/schema";
import {
  GetAutoUpdateSettingsResponse,
  UpdateAutoUpdateSettingsBody,
  UpdateAutoUpdateSettingsResponse,
} from "@workspace/api-zod";
import { eq, sql } from "drizzle-orm";
import { requireAdmin, type AdminRequest } from "../middlewares/requireAdmin";
import { requireFeatureEnabled } from "../middlewares/requireFeatureEnabled";

const router = Router();
const AUTO_UPDATE_KEY = "auto_update_enabled";
const AUTO_UPDATE_SCHEDULE = "15th of each month at 03:00";
const AUTO_UPDATE_TIME_ZONE = "America/Guyana";
const AUTO_UPDATE_TIMER_FILE = "/etc/systemd/system/gyds-explorer-auto-update.timer";
const MANUAL_UPDATE_KEY = "manual_update_request";
const MANUAL_UPDATE_TIMER_FILE = "/etc/systemd/system/gyds-explorer-update-request.timer";
const MANUAL_UPDATE_REQUEST_STALE = "30 minutes";
const MANUAL_UPDATE_RUNNING_STALE = "3 hours";
const MAINNET_DEX_KEY = "mainnet_dex_config";
const ADDITIONAL_NETWORK_RPC_KEY = "additional_network_rpc_settings";
const TESTNET_FAUCET_AMOUNT_KEY = "testnet_faucet_native_amount";
const MAINNET_CHAIN_ID = 198282;
const GYD_COLLATERAL_DRAFT_KEY = "gyd_collateral_oracle_draft";
const GYD_COLLATERAL_DRAFT_FIELDS = [
  "tokenAddress",
  "tokenDecimals",
  "tokenSourceUrl",
  "feedAddress",
  "feedDecimals",
  "feedMaxAgeSeconds",
  "feedSourceUrl",
  "timelockAddress",
  "emergencyPauserAddress",
  "haircutBps",
  "allocationBps",
  "maxDeposit",
  "maxMint",
  "auditUrl",
  "custodyPolicyUrl",
  "redemptionPolicyUrl",
] as const;
type GydCollateralDraftField = typeof GYD_COLLATERAL_DRAFT_FIELDS[number];
type GydCollateralDraft = Record<GydCollateralDraftField, string>;
const EMPTY_GYD_COLLATERAL_DRAFT: GydCollateralDraft = {
  tokenAddress: "",
  tokenDecimals: "",
  tokenSourceUrl: "",
  feedAddress: "",
  feedDecimals: "",
  feedMaxAgeSeconds: "",
  feedSourceUrl: "",
  timelockAddress: "",
  emergencyPauserAddress: "",
  haircutBps: "",
  allocationBps: "",
  maxDeposit: "",
  maxMint: "",
  auditUrl: "",
  custodyPolicyUrl: "",
  redemptionPolicyUrl: "",
};
const DEFAULT_TESTNET_FAUCET_AMOUNT = "100";
const MAINNET_ROUTER_METHODS = [
  "getAmountsOut(uint256,address[])",
  "swapExactETHForTokens(uint256,address[],address,uint256)",
  "swapExactTokensForETH(uint256,uint256,address[],address,uint256)",
  "swapExactTokensForTokens(uint256,uint256,address[],address,uint256)",
] as const;

interface MainnetDexToken {
  address: string;
  symbol: string;
  decimals: number;
}

interface MainnetDexConfig {
  chainId: number;
  enabled: boolean;
  routerAddress: string;
  routerAbi: unknown[];
  wrappedNativeAddress: string;
  tokens: MainnetDexToken[];
}

const EMPTY_MAINNET_DEX_CONFIG: MainnetDexConfig = {
  chainId: MAINNET_CHAIN_ID,
  enabled: false,
  routerAddress: "",
  routerAbi: [],
  wrappedNativeAddress: "",
  tokens: [],
};

function isAutoUpdateSchedulerInstalled() {
  return existsSync(AUTO_UPDATE_TIMER_FILE);
}

function isManualUpdateRunnerInstalled() {
  return existsSync(MANUAL_UPDATE_TIMER_FILE);
}

// Wallet-facing URLs are intentionally separate from private node upstreams.
export function validateWalletRpcUrls(value: unknown): string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 2) {
    throw new Error("Enter a primary public HTTPS RPC URL and an optional fallback.");
  }
  return [...new Set(value.map((raw) => {
    if (typeof raw !== "string" || raw.length > 2048) throw new Error("Invalid wallet RPC URL.");
    const url = new URL(raw.trim());
    const host = url.hostname.toLowerCase();
    if (url.protocol !== "https:" || url.username || url.password || url.hash ||
        host === "localhost" || !host.includes(".") || host.endsWith(".local") ||
        host.endsWith(".internal") || host.endsWith(".localhost") || host.includes(":") ||
        /^(0|10|127)\./.test(host) || /^192\.168\./.test(host) ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(host) || /^169\.254\./.test(host)) {
      throw new Error("Wallet RPC URLs must use public HTTPS addresses without credentials. Keep localhost URLs in node settings.");
    }
    return raw.trim();
  }))];
}

// Without an admin override, wallets must use this deployment's own RPC proxy
// so traffic reaches the nodes configured on this server, not a hosted fallback.
export function defaultWalletRpcUrls(req: Request, network: "mainnet" | "testnet"): string[] {
  const headers = req.headers ?? {};
  const forwardedProto = String(headers["x-forwarded-proto"] || "").split(",")[0].trim();
  const forwardedHost = String(headers["x-forwarded-host"] || "").split(",")[0].trim();
  const proto = forwardedProto === "https" || forwardedProto === "http"
    ? forwardedProto
    : req.protocol || "http";
  const host = forwardedHost || (typeof req.get === "function" ? req.get("host") : "") || "localhost";
  const origin = `${proto}://${host}`;
  const configured = (process.env.PUBLIC_WALLET_RPC_URL || process.env.VITE_PUBLIC_WALLET_RPC_URL || "").trim();
  let raw = configured || `${origin}/api/rpc`;
  if (raw.startsWith("/")) raw = `${origin}${raw}`;
  try {
    const url = new URL(raw);
    if (!url.pathname || url.pathname === "/") url.pathname = "/api/rpc";
    url.search = "";
    url.searchParams.set("network", network);
    return [url.toString()];
  } catch {
    return [`${origin}/api/rpc?network=${network}`];
  }
}

router.get("/wallet-rpc", requireFeatureEnabled("wallet"), async (req, res) => {
  const network = req.query.network ?? "mainnet";
  if (network !== "mainnet" && network !== "testnet") {
    res.status(400).json({ error: "Select Mainnet or Testnet." });
    return;
  }
  try {
    const [setting] = await db.select({ value: systemSettingsTable.value })
      .from(systemSettingsTable).where(eq(systemSettingsTable.key, `wallet_rpc_${network}`)).limit(1);
    let rpcUrls: string[];
    try {
      rpcUrls = setting ? validateWalletRpcUrls(JSON.parse(setting.value)) : defaultWalletRpcUrls(req, network);
    } catch {
      rpcUrls = defaultWalletRpcUrls(req, network);
    }
    res.setHeader("Cache-Control", "no-store");
    res.json({ network, rpcUrls });
  } catch (err) {
    req.log.error({ err }, "Read wallet RPC settings error");
    res.status(500).json({ error: "Could not load wallet RPC settings." });
  }
});

async function readSetting(key: string): Promise<string | null> {
  const [setting] = await db.select({ value: systemSettingsTable.value })
    .from(systemSettingsTable).where(eq(systemSettingsTable.key, key)).limit(1);
  return setting?.value ?? null;
}

function validateMainnetDexConfig(value: unknown): { config?: MainnetDexConfig; error?: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { error: "Enter a valid Mainnet DEX configuration." };
  const input = value as Record<string, unknown>;
  if (input.chainId !== MAINNET_CHAIN_ID) return { error: `Mainnet chain ID must be ${MAINNET_CHAIN_ID}.` };
  if (typeof input.enabled !== "boolean") return { error: "enabled must be a boolean." };
  const routerAddress = typeof input.routerAddress === "string" ? input.routerAddress.trim() : "";
  const wrappedNativeAddress = typeof input.wrappedNativeAddress === "string" ? input.wrappedNativeAddress.trim() : "";
  if (routerAddress && !isAddress(routerAddress)) return { error: "Enter a valid router contract address." };
  if (wrappedNativeAddress && !isAddress(wrappedNativeAddress)) return { error: "Enter a valid wrapped-native contract address." };
  if (!Array.isArray(input.routerAbi) || input.routerAbi.length > 500 || input.routerAbi.some((item) =>
    (typeof item === "string" && item.length > 2000) ||
    (typeof item !== "string" && (!item || typeof item !== "object" || Array.isArray(item)))
  )) {
    return { error: "Router ABI must be a JSON array of ABI fragments (maximum 500 entries)." };
  }
  const routerAbi = input.routerAbi;
  let routerInterface: Interface | null = null;
  if (routerAbi.length) {
    try { routerInterface = new Interface(routerAbi as InterfaceAbi); }
    catch { return { error: "Router ABI contains invalid or unsupported fragments." }; }
  }
  if (!Array.isArray(input.tokens) || input.tokens.length > 50) return { error: "Supported tokens must be an array of at most 50 entries." };
  const tokens: MainnetDexToken[] = [];
  const seenAddresses = new Set<string>();
  for (const entry of input.tokens) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return { error: "Each token must include a symbol, address, and decimals." };
    const token = entry as Record<string, unknown>;
    if (typeof token.address !== "string" || !isAddress(token.address)) return { error: "Each token needs a valid contract address." };
    if (typeof token.symbol !== "string" || !/^[A-Za-z0-9._-]{1,20}$/.test(token.symbol.trim())) return { error: "Token symbols must be 1–20 letters, numbers, dots, underscores, or hyphens." };
    if (!Number.isInteger(token.decimals) || (token.decimals as number) < 0 || (token.decimals as number) > 36) return { error: "Token decimals must be an integer from 0 to 36." };
    const addressKey = token.address.toLowerCase();
    if (addressKey === wrappedNativeAddress.toLowerCase() || seenAddresses.has(addressKey)) return { error: "Token addresses must be unique and cannot match wrapped native." };
    seenAddresses.add(addressKey);
    tokens.push({ address: token.address.toLowerCase(), symbol: token.symbol.trim(), decimals: token.decimals as number });
  }
  if (input.enabled) {
    if (!routerAddress || !wrappedNativeAddress || tokens.length === 0 || !routerInterface) {
      return { error: "Add the router, wrapped-native address, ABI, and at least one supported token before enabling Mainnet swaps." };
    }
    for (const signature of MAINNET_ROUTER_METHODS) {
      try { if (!routerInterface.getFunction(signature)) return { error: `Router ABI must include ${signature}.` }; }
      catch { return { error: `Router ABI must include ${signature}.` }; }
    }
  }
  return { config: {
    chainId: MAINNET_CHAIN_ID,
    enabled: input.enabled,
    routerAddress: routerAddress.toLowerCase(),
    routerAbi,
    wrappedNativeAddress: wrappedNativeAddress.toLowerCase(),
    tokens,
  } };
}

router.get("/mainnet-dex", requireFeatureEnabled("swap"), async (req, res) => {
  try {
    const value = await readSetting(MAINNET_DEX_KEY);
    const config = value ? validateMainnetDexConfig(JSON.parse(value)).config : EMPTY_MAINNET_DEX_CONFIG;
    if (!config) throw new Error("Stored Mainnet DEX configuration is invalid.");
    res.setHeader("Cache-Control", "no-store");
    res.json(config);
  } catch (err) {
    req.log.error({ err }, "Read Mainnet DEX settings error");
    res.status(500).json({ error: "Could not load Mainnet DEX settings." });
  }
});

router.put("/mainnet-dex", requireAdmin, async (req: AdminRequest, res) => {
  const result = validateMainnetDexConfig(req.body);
  if (!result.config) {
    res.status(400).json({ error: result.error || "Invalid Mainnet DEX configuration." });
    return;
  }
  try {
    const now = new Date();
    await db.insert(systemSettingsTable).values({
      key: MAINNET_DEX_KEY,
      value: JSON.stringify(result.config),
      updatedAt: now,
      updatedBy: req.admin!.walletAddress,
    }).onConflictDoUpdate({
      target: systemSettingsTable.key,
      set: { value: JSON.stringify(result.config), updatedAt: now, updatedBy: req.admin!.walletAddress },
    });
    req.log.info({ enabled: result.config.enabled, by: req.admin!.walletAddress }, "Mainnet DEX settings updated");
    res.json(result.config);
  } catch (err) {
    req.log.error({ err }, "Save Mainnet DEX settings error");
    res.status(500).json({ error: "Could not save Mainnet DEX settings." });
  }
});

router.get("/testnet-faucet", requireFeatureEnabled("faucet"), async (req, res) => {
  try {
    const value = await readSetting(TESTNET_FAUCET_AMOUNT_KEY);
    const amount = value || DEFAULT_TESTNET_FAUCET_AMOUNT;
    res.setHeader("Cache-Control", "no-store");
    res.json({ nativeAmount: amount });
  } catch (err) {
    req.log.error({ err }, "Read Testnet faucet settings error");
    res.status(500).json({ error: "Could not load Testnet faucet settings." });
  }
});

router.put("/testnet-faucet", requireAdmin, async (req: AdminRequest, res) => {
  const amount = typeof req.body?.nativeAmount === "string" ? req.body.nativeAmount.trim() : "";
  if (!/^(?:0|[1-9]\d{0,4})(?:\.\d{1,18})?$/.test(amount)) {
    res.status(400).json({ error: "Enter a positive amount with up to 18 decimal places." });
    return;
  }
  try {
    const units = parseUnits(amount, 18);
    if (units <= 0n || units > parseUnits("10000", 18)) throw new Error("Amount out of range");
    const now = new Date();
    await db.insert(systemSettingsTable).values({
      key: TESTNET_FAUCET_AMOUNT_KEY,
      value: amount,
      updatedAt: now,
      updatedBy: req.admin!.walletAddress,
    }).onConflictDoUpdate({
      target: systemSettingsTable.key,
      set: { value: amount, updatedAt: now, updatedBy: req.admin!.walletAddress },
    });
    req.log.info({ nativeAmount: amount, by: req.admin!.walletAddress }, "Testnet faucet amount updated");
    res.json({ nativeAmount: amount });
  } catch {
    res.status(400).json({ error: "Amount must be greater than 0 and no more than 10,000 TGYDS." });
  }
});

router.put("/wallet-rpc", requireAdmin, async (req: AdminRequest, res) => {
  const network = req.body?.network;
  if (network !== "mainnet" && network !== "testnet") {
    res.status(400).json({ error: "Select Mainnet or Testnet." });
    return;
  }
  let rpcUrls: string[];
  try { rpcUrls = validateWalletRpcUrls(req.body?.rpcUrls); }
  catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Invalid wallet RPC URLs." });
    return;
  }
  try {
    const values = { value: JSON.stringify(rpcUrls), updatedAt: new Date(), updatedBy: req.admin!.walletAddress };
    await db.insert(systemSettingsTable).values({ key: `wallet_rpc_${network}`, ...values })
      .onConflictDoUpdate({ target: systemSettingsTable.key, set: values });
    res.json({ network, rpcUrls });
  } catch (err) {
    req.log.error({ err }, "Save wallet RPC settings error");
    res.status(500).json({ error: "Could not save wallet RPC settings." });
  }
});

export interface AdditionalNetworkRpcSetting {
  id: string;
  name: string;
  family: "evm" | "solana" | "other";
  networkId: string;
  rpcUrls: string[];
}

export function validateAdditionalNetworkRpcSettings(value: unknown): AdditionalNetworkRpcSetting[] {
  if (!Array.isArray(value) || value.length > 50) {
    throw new Error("Add no more than 50 network RPC configurations.");
  }
  const seen = new Set<string>();
  return value.map((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error("Each network configuration must be an object.");
    }
    const input = entry as Record<string, unknown>;
    const id = typeof input.id === "string" ? input.id.trim().toLowerCase() : "";
    const name = typeof input.name === "string" ? input.name.trim() : "";
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) || id.length > 64) {
      throw new Error("Network IDs must use lowercase letters, numbers, and hyphens.");
    }
    if (!name || name.length > 80) throw new Error("Network names must be 1–80 characters.");
    if (seen.has(id)) throw new Error(`Network ID “${id}” is duplicated.`);
    seen.add(id);
    if (input.family !== "evm" && input.family !== "solana" && input.family !== "other") {
      throw new Error(`Choose a supported network family for ${name}.`);
    }
    const networkId = typeof input.networkId === "string" ? input.networkId.trim() : "";
    if (networkId.length > 100) throw new Error(`Network identifier for ${name} is too long.`);
    if (input.family === "evm" && networkId && !/^[1-9]\d{0,19}$/.test(networkId)) {
      throw new Error(`EVM chain ID for ${name} must be a positive integer.`);
    }
    return { id, name, family: input.family, networkId, rpcUrls: validateWalletRpcUrls(input.rpcUrls) };
  });
}

router.get("/additional-network-rpc", requireFeatureEnabled("wallet"), async (req, res) => {
  try {
    const value = await readSetting(ADDITIONAL_NETWORK_RPC_KEY);
    const settings = validateAdditionalNetworkRpcSettings(value ? JSON.parse(value) : []);
    res.setHeader("Cache-Control", "no-store");
    res.json({ networks: settings });
  } catch (err) {
    req.log.error({ err }, "Read additional network RPC settings error");
    res.status(500).json({ error: "Could not load additional network RPC settings." });
  }
});

router.put("/additional-network-rpc", requireAdmin, async (req: AdminRequest, res) => {
  let networks: AdditionalNetworkRpcSetting[];
  try { networks = validateAdditionalNetworkRpcSettings(req.body?.networks); }
  catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Invalid network RPC settings." });
    return;
  }
  try {
    const values = { value: JSON.stringify(networks), updatedAt: new Date(), updatedBy: req.admin!.walletAddress };
    await db.insert(systemSettingsTable).values({ key: ADDITIONAL_NETWORK_RPC_KEY, ...values })
      .onConflictDoUpdate({ target: systemSettingsTable.key, set: values });
    res.setHeader("Cache-Control", "no-store");
    res.json({ networks });
  } catch (err) {
    req.log.error({ err }, "Save additional network RPC settings error");
    res.status(500).json({ error: "Could not save additional network RPC settings." });
  }
});

function validateGydCollateralDraft(value: unknown): { config?: GydCollateralDraft; error?: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { error: "Enter a valid GYD collateral draft." };
  const input = value as Record<string, unknown>;
  const allowedFields = new Set<string>(GYD_COLLATERAL_DRAFT_FIELDS);
  if (Object.keys(input).some((field) => !allowedFields.has(field))) {
    return { error: "Only review-draft fields may be saved; activation settings are not supported." };
  }

  const config = { ...EMPTY_GYD_COLLATERAL_DRAFT };
  for (const field of GYD_COLLATERAL_DRAFT_FIELDS) {
    const raw = input[field];
    if (raw === undefined || raw === null) continue;
    if (typeof raw !== "string" || raw.length > 2048) return { error: `${field} must be text no longer than 2048 characters.` };
    config[field] = raw.trim();
  }

  for (const field of ["tokenAddress", "feedAddress", "timelockAddress", "emergencyPauserAddress"] as const) {
    const address = config[field];
    if (address && !isAddress(address)) return { error: `${field} must be a valid EVM address.` };
    if (address) config[field] = address.toLowerCase();
  }

  const numericLimits: Partial<Record<GydCollateralDraftField, { min: number; max: number }>> = {
    tokenDecimals: { min: 0, max: 18 },
    feedDecimals: { min: 0, max: 18 },
    feedMaxAgeSeconds: { min: 1, max: 30 * 24 * 60 * 60 },
    haircutBps: { min: 0, max: 10_000 },
    allocationBps: { min: 1, max: 10_000 },
  };
  for (const [field, limits] of Object.entries(numericLimits) as [GydCollateralDraftField, { min: number; max: number }][]) {
    const text = config[field];
    if (!text) continue;
    if (!/^\d{1,10}$/.test(text)) return { error: `${field} must be a whole number.` };
    const numeric = Number(text);
    if (!Number.isSafeInteger(numeric) || numeric < limits.min || numeric > limits.max) {
      return { error: `${field} must be between ${limits.min} and ${limits.max}.` };
    }
  }

  const uint256Max = (1n << 256n) - 1n;
  for (const field of ["maxDeposit", "maxMint"] as const) {
    const text = config[field];
    if (!text) continue;
    if (!/^\d{1,78}$/.test(text)) return { error: `${field} must be a positive uint256 integer in token base units.` };
    const units = BigInt(text);
    if (units <= 0n || units > uint256Max) return { error: `${field} must be a positive uint256 integer in token base units.` };
  }

  for (const field of ["tokenSourceUrl", "feedSourceUrl", "auditUrl", "custodyPolicyUrl", "redemptionPolicyUrl"] as const) {
    const text = config[field];
    if (!text) continue;
    try {
      const url = new URL(text);
      if (url.protocol !== "https:" || !url.hostname.includes(".") || url.username || url.password || url.hash) {
        return { error: `${field} must be a public HTTPS URL without credentials or a fragment.` };
      }
    } catch {
      return { error: `${field} must be a valid HTTPS URL.` };
    }
  }

  return { config };
}

function makeGydCollateralDraftResponse(config: GydCollateralDraft, updatedAt: Date | null) {
  return {
    ...config,
    chainId: MAINNET_CHAIN_ID as 198282,
    status: "draft" as const,
    updatedAt: updatedAt?.toISOString() ?? null,
  };
}

router.get("/gyd-collateral-draft", requireAdmin, async (req, res): Promise<void> => {
  try {
    const [setting] = await db
      .select({ value: systemSettingsTable.value, updatedAt: systemSettingsTable.updatedAt })
      .from(systemSettingsTable)
      .where(eq(systemSettingsTable.key, GYD_COLLATERAL_DRAFT_KEY))
      .limit(1);
    const parsed = setting ? JSON.parse(setting.value) : EMPTY_GYD_COLLATERAL_DRAFT;
    const result = validateGydCollateralDraft(parsed);
    if (!result.config) throw new Error(result.error || "Stored GYD collateral draft is invalid.");
    res.setHeader("Cache-Control", "no-store");
    res.json(makeGydCollateralDraftResponse(result.config, setting?.updatedAt ?? null));
  } catch (err) {
    req.log.error({ err }, "Read GYD collateral draft error");
    res.status(500).json({ error: "Could not load GYD collateral draft." });
  }
});

router.put("/gyd-collateral-draft", requireAdmin, async (req: AdminRequest, res): Promise<void> => {
  const result = validateGydCollateralDraft(req.body);
  if (!result.config) {
    res.status(400).json({ error: result.error || "Invalid GYD collateral draft." });
    return;
  }
  try {
    const now = new Date();
    await db
      .insert(systemSettingsTable)
      .values({
        key: GYD_COLLATERAL_DRAFT_KEY,
        value: JSON.stringify(result.config),
        updatedAt: now,
        updatedBy: req.admin!.walletAddress,
      })
      .onConflictDoUpdate({
        target: systemSettingsTable.key,
        set: { value: JSON.stringify(result.config), updatedAt: now, updatedBy: req.admin!.walletAddress },
      });
    req.log.info({ by: req.admin!.walletAddress }, "GYD collateral review draft saved");
    res.setHeader("Cache-Control", "no-store");
    res.json(makeGydCollateralDraftResponse(result.config, now));
  } catch (err) {
    req.log.error({ err }, "Save GYD collateral draft error");
    res.status(500).json({ error: "Could not save GYD collateral draft." });
  }
});

const GYD_ETHEREUM_RESERVE_KEY = "gyd_ethereum_reserve_wallets";
const ETHEREUM_MAINNET_CHAIN_ID = 1;
const ETHEREUM_USDT_ADDRESS = "0xdAC17F958D2ee523a2206206994597C13D831ec7";
const ETHEREUM_USDT_DECIMALS = 6;
const MAX_GYD_RESERVE_WALLETS = 20;
const GYD_USDT_INTERFACE = new Interface([
  "function balanceOf(address account) view returns (uint256)",
  "function decimals() view returns (uint8)",
]);
let ethereumReserveRpcRequestId = 0;

interface GydEthereumReserveWallet {
  address: string;
  balance: string | null;
}

interface EthereumRpcPayload {
  id?: number;
  result?: unknown;
  error?: { message?: string };
}

function validateGydReserveWallets(value: unknown): { wallets?: string[]; error?: string } {
  if (!Array.isArray(value) || value.length > MAX_GYD_RESERVE_WALLETS) {
    return { error: `Enter no more than ${MAX_GYD_RESERVE_WALLETS} Ethereum wallet addresses.` };
  }
  const wallets: string[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    if (typeof raw !== "string" || !isAddress(raw.trim())) {
      return { error: "Every reserve wallet must be a valid Ethereum address." };
    }
    const address = raw.trim().toLowerCase();
    if (seen.has(address)) return { error: "Reserve wallet addresses must be unique." };
    seen.add(address);
    wallets.push(address);
  }
  return { wallets };
}

async function ethereumReserveRpc(url: string, method: string, params: unknown[]): Promise<unknown> {
  const id = ++ethereumReserveRpcRequestId;
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new Error("Ethereum RPC returned a non-success status.");
  const payload = await response.json() as EthereumRpcPayload;
  if (payload.id !== id || payload.error || !Object.hasOwn(payload, "result")) {
    throw new Error("Ethereum RPC returned an invalid JSON-RPC response.");
  }
  return payload.result;
}

function decodeRpcUint(value: unknown): bigint {
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]+$/.test(value)) {
    throw new Error("Ethereum RPC returned an invalid integer result.");
  }
  return BigInt(value);
}

async function observeEthereumUsdt(walletAddresses: string[], rpcUrl: string) {
  const chainId = decodeRpcUint(await ethereumReserveRpc(rpcUrl, "eth_chainId", []));
  if (chainId !== BigInt(ETHEREUM_MAINNET_CHAIN_ID)) throw new Error("Configured RPC is not Ethereum mainnet.");

  const blockValue = await ethereumReserveRpc(rpcUrl, "eth_getBlockByNumber", ["finalized", false]);
  if (!blockValue || typeof blockValue !== "object") throw new Error("Finalized Ethereum block is unavailable.");
  const block = blockValue as Record<string, unknown>;
  if (typeof block.number !== "string" || typeof block.hash !== "string" || typeof block.timestamp !== "string"
    || !/^0x[0-9a-fA-F]{64}$/.test(block.hash)) {
    throw new Error("Ethereum RPC returned an invalid finalized block.");
  }

  const blockNumber = decodeRpcUint(block.number);
  const blockTimestamp = decodeRpcUint(block.timestamp);
  if (blockNumber > BigInt(Number.MAX_SAFE_INTEGER) || blockTimestamp > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("Finalized Ethereum block metadata is out of range.");
  }
  const blockTag = `0x${blockNumber.toString(16)}`;
  const code = await ethereumReserveRpc(rpcUrl, "eth_getCode", [ETHEREUM_USDT_ADDRESS, blockTag]);
  if (typeof code !== "string" || !/^0x[0-9a-fA-F]*$/.test(code) || code === "0x") {
    throw new Error("Official Ethereum USDT contract code is unavailable at the finalized block.");
  }

  const decimalsData = await ethereumReserveRpc(rpcUrl, "eth_call", [
    { to: ETHEREUM_USDT_ADDRESS, data: GYD_USDT_INTERFACE.encodeFunctionData("decimals") }, blockTag,
  ]);
  if (typeof decimalsData !== "string" || Number(GYD_USDT_INTERFACE.decodeFunctionResult("decimals", decimalsData)[0]) !== ETHEREUM_USDT_DECIMALS) {
    throw new Error("Ethereum USDT decimals did not match the expected six decimals.");
  }

  const rawBalances = await Promise.all(walletAddresses.map(async (address) => {
    const result = await ethereumReserveRpc(rpcUrl, "eth_call", [
      { to: ETHEREUM_USDT_ADDRESS, data: GYD_USDT_INTERFACE.encodeFunctionData("balanceOf", [address]) }, blockTag,
    ]);
    if (typeof result !== "string") throw new Error("Ethereum RPC returned an invalid token balance.");
    const [balance] = GYD_USDT_INTERFACE.decodeFunctionResult("balanceOf", result);
    return { address, rawBalance: balance as bigint };
  }));
  const wallets: GydEthereumReserveWallet[] = rawBalances.map(({ address, rawBalance }) => ({
    address,
    balance: formatUnits(rawBalance, ETHEREUM_USDT_DECIMALS),
  }));
  const total = rawBalances.reduce((sum, wallet) => sum + wallet.rawBalance, 0n);

  return {
    wallets,
    totalBalance: formatUnits(total, ETHEREUM_USDT_DECIMALS),
    finalizedBlock: {
      number: Number(blockNumber),
      hash: block.hash,
      timestamp: new Date(Number(blockTimestamp) * 1000).toISOString(),
    },
    observedAt: new Date().toISOString(),
  };
}

function makeGydEthereumReserveResponse(
  wallets: string[],
  updatedAt: Date | null,
  status: "not-configured" | "awaiting-rpc" | "available" | "unavailable",
  notice: string | null,
  observation?: Awaited<ReturnType<typeof observeEthereumUsdt>>,
) {
  return {
    status,
    chainId: ETHEREUM_MAINNET_CHAIN_ID as 1,
    tokenAddress: ETHEREUM_USDT_ADDRESS,
    tokenDecimals: ETHEREUM_USDT_DECIMALS as 6,
    wallets: observation?.wallets ?? wallets.map((address) => ({ address, balance: null })),
    totalBalance: observation?.totalBalance ?? null,
    finalizedBlock: observation?.finalizedBlock ?? null,
    observedAt: observation?.observedAt ?? null,
    updatedAt: updatedAt?.toISOString() ?? null,
    notice,
  };
}

router.get("/gyd-ethereum-reserve", requireAdmin, async (req, res): Promise<void> => {
  try {
    const [setting] = await db.select({ value: systemSettingsTable.value, updatedAt: systemSettingsTable.updatedAt })
      .from(systemSettingsTable).where(eq(systemSettingsTable.key, GYD_ETHEREUM_RESERVE_KEY)).limit(1);
    const parsed = setting ? JSON.parse(setting.value) : [];
    const validated = validateGydReserveWallets(parsed);
    if (!validated.wallets) throw new Error("Stored Ethereum reserve wallet list is invalid.");
    const { wallets } = validated;
    res.setHeader("Cache-Control", "no-store");

    if (wallets.length === 0) {
      res.json(makeGydEthereumReserveResponse(wallets, setting?.updatedAt ?? null, "not-configured", null));
      return;
    }

    const configuredUrl = process.env.GYD_ETHEREUM_RPC_URL?.trim();
    if (!configuredUrl) {
      res.json(makeGydEthereumReserveResponse(
        wallets,
        setting?.updatedAt ?? null,
        "awaiting-rpc",
        "GYD_ETHEREUM_RPC_URL is not configured. No GYDSChain RPC or public fallback is used.",
      ));
      return;
    }

    let rpcUrl: string;
    try {
      [rpcUrl] = validateWalletRpcUrls([configuredUrl]);
    } catch {
      res.json(makeGydEthereumReserveResponse(
        wallets,
        setting?.updatedAt ?? null,
        "unavailable",
        "The server Ethereum RPC endpoint is invalid; use a public HTTPS Ethereum mainnet endpoint.",
      ));
      return;
    }

    try {
      const observation = await observeEthereumUsdt(wallets, rpcUrl);
      res.json(makeGydEthereumReserveResponse(wallets, setting?.updatedAt ?? null, "available", null, observation));
    } catch {
      req.log.warn("Ethereum reserve observation unavailable; provider details withheld.");
      res.json(makeGydEthereumReserveResponse(
        wallets,
        setting?.updatedAt ?? null,
        "unavailable",
        "Finalized Ethereum state could not be verified. No latest-block or alternate-network fallback is used.",
      ));
    }
  } catch (err) {
    req.log.error({ err }, "Read GYD Ethereum reserve monitor error");
    res.status(500).json({ error: "Could not load Ethereum reserve monitor settings." });
  }
});

router.put("/gyd-ethereum-reserve", requireAdmin, async (req: AdminRequest, res): Promise<void> => {
  if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)
    || Object.keys(req.body).some((key) => key !== "wallets")) {
    res.status(400).json({ error: "Only the reserve wallet list may be saved." });
    return;
  }
  const result = validateGydReserveWallets(req.body.wallets);
  if (!result.wallets) {
    res.status(400).json({ error: result.error || "Invalid Ethereum reserve wallet list." });
    return;
  }
  try {
    const now = new Date();
    const value = JSON.stringify(result.wallets);
    await db.insert(systemSettingsTable)
      .values({ key: GYD_ETHEREUM_RESERVE_KEY, value, updatedAt: now, updatedBy: req.admin!.walletAddress })
      .onConflictDoUpdate({ target: systemSettingsTable.key, set: { value, updatedAt: now, updatedBy: req.admin!.walletAddress } });
    req.log.info({ count: result.wallets.length, by: req.admin!.walletAddress }, "GYD Ethereum reserve wallet list updated");
    res.setHeader("Cache-Control", "no-store");
    res.json(makeGydEthereumReserveResponse(result.wallets, now, result.wallets.length ? "awaiting-rpc" : "not-configured", null));
  } catch (err) {
    req.log.error({ err }, "Save GYD Ethereum reserve wallet list error");
    res.status(500).json({ error: "Could not save Ethereum reserve wallet list." });
  }
});

function makeResponse(enabled: boolean, updatedAt: Date | null) {
  return {
    enabled,
    schedulerInstalled: isAutoUpdateSchedulerInstalled(),
    schedule: AUTO_UPDATE_SCHEDULE,
    timeZone: AUTO_UPDATE_TIME_ZONE,
    updatedAt: updatedAt?.toISOString() ?? null,
  };
}

router.get("/auto-update", requireAdmin, async (req, res): Promise<void> => {
  try {
    const [setting] = await db
      .select({ value: systemSettingsTable.value, updatedAt: systemSettingsTable.updatedAt })
      .from(systemSettingsTable)
      .where(eq(systemSettingsTable.key, AUTO_UPDATE_KEY))
      .limit(1);

    res.json(GetAutoUpdateSettingsResponse.parse(
      makeResponse(setting?.value === "true", setting?.updatedAt ?? null),
    ));
  } catch (err) {
    req.log.error({ err }, "Read automatic update settings error");
    res.status(500).json({ error: "Could not read automatic update settings" });
  }
});

router.put("/auto-update", requireAdmin, async (req: AdminRequest, res): Promise<void> => {
  const input = UpdateAutoUpdateSettingsBody.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ error: input.error.message });
    return;
  }
  if (!isAutoUpdateSchedulerInstalled()) {
    res.status(503).json({
      error: "The monthly update timer is not installed on this server. Run the Ubuntu update script first.",
    });
    return;
  }

  try {
    const now = new Date();
    const [setting] = await db
      .insert(systemSettingsTable)
      .values({
        key: AUTO_UPDATE_KEY,
        value: String(input.data.enabled),
        updatedAt: now,
        updatedBy: req.admin?.walletAddress ?? null,
      })
      .onConflictDoUpdate({
        target: systemSettingsTable.key,
        set: {
          value: String(input.data.enabled),
          updatedAt: now,
          updatedBy: req.admin?.walletAddress ?? null,
        },
      })
      .returning({ value: systemSettingsTable.value, updatedAt: systemSettingsTable.updatedAt });

    req.log.info({ enabled: setting.value === "true" }, "Automatic monthly updates changed");
    res.json(UpdateAutoUpdateSettingsResponse.parse(
      makeResponse(setting.value === "true", setting.updatedAt),
    ));
  } catch (err) {
    req.log.error({ err }, "Update automatic update settings error");
    res.status(500).json({ error: "Could not update automatic update settings" });
  }
});

type ManualUpdateStatus = "idle" | "requested" | "running" | "succeeded" | "failed";
const MANUAL_UPDATE_STATUSES: readonly ManualUpdateStatus[] = ["requested", "running", "succeeded", "failed"];

function optionalString(value: unknown, maxLength: number): string | null {
  return typeof value === "string" && value.length > 0 ? value.slice(0, maxLength) : null;
}

export function makeManualUpdateResponse(rawValue: string | null | undefined, updatedAt: Date | null) {
  let stored: Record<string, unknown> = {};
  try {
    const parsed = rawValue ? JSON.parse(rawValue) : {};
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) stored = parsed;
  } catch {
    stored = {};
  }
  const status = MANUAL_UPDATE_STATUSES.includes(stored.status as ManualUpdateStatus)
    ? stored.status as ManualUpdateStatus
    : "idle";
  return {
    runnerInstalled: isManualUpdateRunnerInstalled(),
    status,
    requestedAt: optionalString(stored.requestedAt, 40),
    requestedBy: optionalString(stored.requestedBy, 42),
    startedAt: optionalString(stored.startedAt, 40),
    finishedAt: optionalString(stored.finishedAt, 40),
    fromCommit: optionalString(stored.fromCommit, 40),
    toCommit: optionalString(stored.toCommit, 40),
    message: optionalString(stored.message, 500),
    updatedAt: updatedAt?.toISOString() ?? null,
  };
}

async function readManualUpdateSetting() {
  const [setting] = await db
    .select({ value: systemSettingsTable.value, updatedAt: systemSettingsTable.updatedAt })
    .from(systemSettingsTable)
    .where(eq(systemSettingsTable.key, MANUAL_UPDATE_KEY))
    .limit(1);
  return setting;
}

router.get("/manual-update", requireAdmin, async (req, res): Promise<void> => {
  try {
    const setting = await readManualUpdateSetting();
    res.setHeader("Cache-Control", "no-store");
    res.json(makeManualUpdateResponse(setting?.value, setting?.updatedAt ?? null));
  } catch (err) {
    req.log.error({ err }, "Read manual update status error");
    res.status(500).json({ error: "Could not read update status." });
  }
});

router.post("/manual-update", requireAdmin, async (req: AdminRequest, res): Promise<void> => {
  if (req.body && (typeof req.body !== "object" || Array.isArray(req.body) || Object.keys(req.body).length > 0)) {
    res.status(400).json({ error: "This request does not accept any fields." });
    return;
  }
  if (!isManualUpdateRunnerInstalled()) {
    res.status(503).json({
      error: "The update runner is not installed on this server. Run sudo ./update.sh on the Ubuntu server first.",
    });
    return;
  }

  const requestedBy = req.admin!.walletAddress;
  const value = JSON.stringify({
    status: "requested",
    requestedAt: new Date().toISOString(),
    requestedBy,
    message: "Waiting for the server update runner.",
  });

  try {
    // Only replace the request when nothing is pending or running. Stale
    // states (runner never picked it up, or the server died mid-update) can be retried.
    const result = await db.execute(sql`
      INSERT INTO system_settings (key, value, updated_at, updated_by)
      VALUES (${MANUAL_UPDATE_KEY}, ${value}, NOW(), ${requestedBy})
      ON CONFLICT (key) DO UPDATE
        SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by
        WHERE NOT (
          (system_settings.value::jsonb->>'status' = 'requested'
            AND system_settings.updated_at > NOW() - ${MANUAL_UPDATE_REQUEST_STALE}::interval)
          OR (system_settings.value::jsonb->>'status' = 'running'
            AND system_settings.updated_at > NOW() - ${MANUAL_UPDATE_RUNNING_STALE}::interval)
        )
      RETURNING value, updated_at
    `);
    const row = result.rows[0] as { value: string; updated_at: Date | string } | undefined;
    res.setHeader("Cache-Control", "no-store");
    if (!row) {
      const current = await readManualUpdateSetting();
      res.status(409).json({
        error: "An update is already queued or running.",
        ...makeManualUpdateResponse(current?.value, current?.updatedAt ?? null),
      });
      return;
    }
    req.log.info({ by: requestedBy }, "Admin requested Git update and rebuild");
    res.status(202).json(makeManualUpdateResponse(row.value, new Date(row.updated_at)));
  } catch (err) {
    req.log.error({ err }, "Request manual update error");
    res.status(500).json({ error: "Could not queue the update." });
  }
});

export default router;
