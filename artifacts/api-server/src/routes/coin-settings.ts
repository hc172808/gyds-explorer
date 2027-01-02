import { Router, type Request } from "express";
import { db } from "@workspace/db";
import { coinSettingsTable, systemSettingsTable } from "@workspace/db/schema";
import { eq } from "drizzle-orm";
import { requireAdmin, type AdminRequest } from "../middlewares/requireAdmin";
import { defaultWalletRpcUrls, validateWalletRpcUrls } from "./system-settings";
import { verifyPublishedGyd } from "../lib/wallet-token";

const router = Router();
const SYMBOL_PATTERN = /^[A-Za-z0-9]{1,20}$/;
const CORE_COIN_DECIMALS: Record<string, number> = { GYDS: 18, GYD: 6 };
const DEFAULT_COIN_SETTINGS = [
  { symbol: "GYDS", name: "GYDSChain", decimals: 18, contractAddress: null, logoUrl: "/assets/gyds-logo.png", description: "Native coin of the GYDS network." },
  { symbol: "GYD", name: "GYD", decimals: 6, contractAddress: null, logoUrl: "/assets/gyd-logo.png", description: "Stablecoin of the GYDS network." },
];

async function publicRpcUrls(req: Request, network: "mainnet" | "testnet") {
  const [setting] = await db.select({ value: systemSettingsTable.value }).from(systemSettingsTable)
    .where(eq(systemSettingsTable.key, `wallet_rpc_${network}`)).limit(1);
  return validateWalletRpcUrls(setting ? JSON.parse(setting.value) : defaultWalletRpcUrls(req, network));
}

function optionalOfficialUrl(raw: string | undefined): string | null {
  const value = raw?.trim();
  if (!value) return null;
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.hash) {
    throw new Error("Official links must be credential-free public HTTPS URLs.");
  }
  return url.toString();
}

// Runtime document; private node upstreams and admin data are never included.
router.get("/wallet-metadata", async (req, res) => {
  const network = req.query.network ?? "mainnet";
  if (network !== "mainnet" && network !== "testnet") { res.status(400).json({ error: "Select Mainnet or Testnet." }); return; }
  try {
    const rpcUrls = await publicRpcUrls(req, network);
    const explorer = new URL(process.env.VITE_EXPLORER_URL || process.env.EXPLORER_URL || "https://explorer.netlifegy.com");
    validateWalletRpcUrls([explorer.toString()]);
    const [saved] = network === "mainnet" ? await db.select().from(coinSettingsTable).where(eq(coinSettingsTable.symbol, "GYD")).limit(1) : [];
    const address = saved?.contractAddress || (network === "mainnet" ? process.env.VITE_GYD_TOKEN_ADDRESS : "");
    let token = null;
    let tokenStatus = network === "testnet" ? "Mainnet GYD is not available on Testnet." : "GYD contract address not published.";
    if (address) {
      try { token = await verifyPublishedGyd(address, rpcUrls); tokenStatus = "Metadata verified; reserves, redemption and audit approval are not verified."; }
      catch { tokenStatus = "GYD metadata verification failed; token import is unavailable."; }
    }
    const logoUrl = new URL("/assets/gyds-logo.png", explorer).toString();
    const officialLinks = {
      website: optionalOfficialUrl(process.env.OFFICIAL_WEBSITE_URL || process.env.VITE_OFFICIAL_WEBSITE_URL),
      explorer: explorer.toString(),
      documentation: optionalOfficialUrl(process.env.OFFICIAL_DOCUMENTATION_URL),
      support: optionalOfficialUrl(process.env.OFFICIAL_SUPPORT_URL),
      terms: new URL("/terms", explorer).toString(),
      privacy: optionalOfficialUrl(process.env.OFFICIAL_PRIVACY_URL),
    };
    const linksComplete = Object.values(officialLinks).every(Boolean);
    res.setHeader("Cache-Control", "no-store");
    res.json({ schemaVersion: 1, network, chainId: network === "mainnet" ? 198282 : 198281,
      chainName: network === "mainnet" ? "GYDSChain" : "GYDS Private Testnet", rpcUrls,
      nativeCurrency: { name: network === "mainnet" ? "GYDSChain" : "TGYDS", symbol: network === "mainnet" ? "GYDS" : "TGYDS", decimals: 18 },
      blockExplorerUrl: explorer.toString(), logoUrl, officialLinks,
      officialLinksStatus: linksComplete ? "Configured; verify every destination externally before registry submission." : "Incomplete; owner-confirmed website, documentation, support and privacy HTTPS links are still required.",
      tokens: token ? [{ ...token, logoUrl: new URL("/assets/gyd-logo.png", explorer).toString() }] : [], tokenStatus,
      registryStatus: "Not submitted or approved by this application.",
    });
  } catch (err) { req.log.error({ err }, "Wallet metadata unavailable"); res.status(503).json({ error: "Public HTTPS wallet metadata is not configured or available." }); }
});

function withCoreCoinDecimals<T extends { symbol: string; decimals: number }>(setting: T): T {
  const fixedDecimals = CORE_COIN_DECIMALS[setting.symbol.toUpperCase()];
  return fixedDecimals === undefined ? setting : { ...setting, decimals: fixedDecimals };
}

function validUrl(value: unknown): value is string {
  if (typeof value !== "string" || !value.trim()) return false;
  if (value.startsWith("/")) return true;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function settingValues(body: Record<string, unknown>) {
  if (typeof body.name !== "string" || !body.name.trim() || body.name.trim().length > 255) {
    return { error: "name is required and must be at most 255 characters" };
  }
  if (!Number.isInteger(body.decimals) || (body.decimals as number) < 0 || (body.decimals as number) > 36) {
    return { error: "decimals must be an integer between 0 and 36" };
  }
  if (body.contractAddress !== null && body.contractAddress !== undefined &&
      (typeof body.contractAddress !== "string" || !/^0x[a-fA-F0-9]{40}$/.test(body.contractAddress))) {
    return { error: "contractAddress must be a valid 0x address or null" };
  }
  if (body.logoUrl !== null && body.logoUrl !== undefined && (!validUrl(body.logoUrl) || body.logoUrl.length > 2048)) {
    return { error: "logoUrl must be a valid HTTP(S) URL or null" };
  }
  if (typeof body.description !== "string" || body.description.length > 5000) {
    return { error: "description must be a string of at most 5000 characters" };
  }
  return {
    values: {
      name: body.name.trim(),
      decimals: body.decimals,
      contractAddress: typeof body.contractAddress === "string" ? body.contractAddress.toLowerCase() : null,
      logoUrl: typeof body.logoUrl === "string" ? body.logoUrl.trim() : null,
      description: body.description.trim(),
    },
  };
}

// GET /coin-settings — list coin settings (public)
router.get("/", async (req, res) => {
  try {
    const settings = await db.select().from(coinSettingsTable).orderBy(coinSettingsTable.symbol);
    res.json(settings.length ? settings.map(withCoreCoinDecimals) : DEFAULT_COIN_SETTINGS);
  } catch (err) {
    req.log.error({ err }, "Fetch coin settings error");
    res.status(500).json({ error: "Internal server error" });
  }
});

// GET /coin-settings/:symbol — get settings for one coin (public)
router.get("/:symbol", async (req, res) => {
  try {
    const rawSymbol = req.params.symbol;
    const symbol = typeof rawSymbol === "string" ? rawSymbol.toUpperCase() : undefined;
    if (!symbol || !SYMBOL_PATTERN.test(symbol)) {
      res.status(400).json({ error: "Invalid coin symbol" });
      return;
    }
    const [settings] = await db.select().from(coinSettingsTable).where(eq(coinSettingsTable.symbol, symbol));
    const fallback = DEFAULT_COIN_SETTINGS.find((coin) => coin.symbol === symbol);
    if (!settings && !fallback) {
      res.status(404).json({ error: "Coin settings not found" });
      return;
    }
    res.json(withCoreCoinDecimals(settings || fallback!));
  } catch (err) {
    req.log.error({ err }, "Fetch coin settings error");
    res.status(500).json({ error: "Internal server error" });
  }
});

// PUT /coin-settings/:symbol — create or update a coin's settings (admin only)
router.put("/:symbol", requireAdmin, async (req: AdminRequest, res) => {
  try {
    const rawSymbol = req.params.symbol;
    const symbol = typeof rawSymbol === "string" ? rawSymbol.toUpperCase() : undefined;
    if (!symbol || !SYMBOL_PATTERN.test(symbol)) {
      res.status(400).json({ error: "Invalid coin symbol" });
      return;
    }
    const body = req.body as Record<string, unknown>;
    const fixedDecimals = CORE_COIN_DECIMALS[symbol];
    if (fixedDecimals !== undefined && body.decimals !== fixedDecimals) {
      res.status(400).json({ error: `${symbol} decimals are fixed at ${fixedDecimals}` });
      return;
    }
    const result = settingValues(body);
    if ("error" in result) {
      res.status(400).json({ error: result.error });
      return;
    }
    if (symbol === "GYDS" && result.values.contractAddress) {
      res.status(400).json({ error: "GYDS is the native coin, not an ERC-20 contract." }); return;
    }
    if (symbol === "GYD" && result.values.contractAddress) {
      if (result.values.name !== "GYD") { res.status(400).json({ error: "The approved GYD name is GYD." }); return; }
      try {
        const verified = await verifyPublishedGyd(result.values.contractAddress, await publicRpcUrls(req, "mainnet"));
        result.values.contractAddress = verified.address;
      } catch {
        res.status(422).json({ error: "GYD was not saved: verify a deployed Mainnet contract with name GYD, symbol GYD and 6 decimals using a reachable public RPC." }); return;
      }
    }
    const values = { symbol, ...result.values, decimals: result.values.decimals as number };
    const [settings] = await db.insert(coinSettingsTable)
      .values(values)
      .onConflictDoUpdate({ target: coinSettingsTable.symbol, set: { ...values, updatedAt: new Date() } })
      .returning();
    req.log.info({ symbol, by: req.admin!.walletAddress }, "Coin settings updated");
    res.json(settings);
  } catch (err) {
    req.log.error({ err }, "Update coin settings error");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
