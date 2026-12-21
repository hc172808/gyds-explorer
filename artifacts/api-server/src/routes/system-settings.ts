import { existsSync } from "node:fs";
import { Interface, isAddress, parseUnits, type InterfaceAbi } from "ethers";
import { Router } from "express";
import { db } from "@workspace/db";
import { systemSettingsTable } from "@workspace/db/schema";
import {
  GetAutoUpdateSettingsResponse,
  UpdateAutoUpdateSettingsBody,
  UpdateAutoUpdateSettingsResponse,
} from "@workspace/api-zod";
import { eq } from "drizzle-orm";
import { requireAdmin, type AdminRequest } from "../middlewares/requireAdmin";

const router = Router();
const AUTO_UPDATE_KEY = "auto_update_enabled";
const AUTO_UPDATE_SCHEDULE = "15th of each month at 03:00";
const AUTO_UPDATE_TIME_ZONE = "America/Guyana";
const AUTO_UPDATE_TIMER_FILE = "/etc/systemd/system/gyds-explorer-auto-update.timer";
const MAINNET_DEX_KEY = "mainnet_dex_config";
const TESTNET_FAUCET_AMOUNT_KEY = "testnet_faucet_native_amount";
const MAINNET_CHAIN_ID = 198282;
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

router.get("/wallet-rpc", async (req, res) => {
  const network = req.query.network ?? "mainnet";
  if (network !== "mainnet" && network !== "testnet") {
    res.status(400).json({ error: "Select Mainnet or Testnet." });
    return;
  }
  try {
    const [setting] = await db.select({ value: systemSettingsTable.value })
      .from(systemSettingsTable).where(eq(systemSettingsTable.key, `wallet_rpc_${network}`)).limit(1);
    const fallback = new URL(process.env.PUBLIC_WALLET_RPC_URL || "https://app.netlifegy.com/api/rpc");
    fallback.searchParams.set("network", network);
    const rpcUrls = validateWalletRpcUrls(setting ? JSON.parse(setting.value) : [fallback.toString()]);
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

router.get("/mainnet-dex", async (req, res) => {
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

router.get("/testnet-faucet", async (req, res) => {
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

export default router;
