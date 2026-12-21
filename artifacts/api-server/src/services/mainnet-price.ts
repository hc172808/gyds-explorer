import { Contract, JsonRpcProvider, formatUnits, isAddress, parseUnits } from "ethers";
import { and, eq, inArray } from "drizzle-orm";
import { db, marketPriceSnapshotsTable } from "@workspace/db";
import { networkNodesTable, systemSettingsTable } from "@workspace/db/schema";

const MAINNET_CHAIN_ID = 198282;
const MAINNET_DEX_KEY = "mainnet_dex_config";
const SNAPSHOT_INTERVAL_MS = 60_000;
const ROUTER_ABI = ["function getAmountsOut(uint256 amountIn,address[] path) view returns (uint256[] amounts)"];
const RPC_TIMEOUT_MS = 8_000;

export interface MainnetPriceToken {
  address: string;
  symbol: string;
  decimals: number;
}

interface MainnetDexConfig {
  chainId: number;
  enabled: boolean;
  routerAddress: string;
  wrappedNativeAddress: string;
  tokens: MainnetPriceToken[];
}

interface MarketPriceLogger {
  warn: (fields: Record<string, unknown>, message: string) => void;
}

function withTimeout<T>(promise: Promise<T>, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), RPC_TIMEOUT_MS);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); },
    );
  });
}

function readConfig(value: unknown): MainnetDexConfig {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Mainnet DEX settings are unavailable.");
  }
  const config = value as Record<string, unknown>;
  const rawTokens = Array.isArray(config.tokens) ? config.tokens : [];
  const tokens = rawTokens.flatMap((entry): MainnetPriceToken[] => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
    const token = entry as Record<string, unknown>;
    if (typeof token.address !== "string" || !isAddress(token.address) ||
        typeof token.symbol !== "string" || !/^[A-Za-z0-9._-]{1,20}$/.test(token.symbol.trim()) ||
        !Number.isInteger(token.decimals) || Number(token.decimals) < 0 || Number(token.decimals) > 36) return [];
    return [{ address: token.address.toLowerCase(), symbol: token.symbol.trim(), decimals: Number(token.decimals) }];
  });
  if (config.chainId !== MAINNET_CHAIN_ID || config.enabled !== true || typeof config.routerAddress !== "string" || !isAddress(config.routerAddress) ||
      typeof config.wrappedNativeAddress !== "string" || !isAddress(config.wrappedNativeAddress) || tokens.length === 0) {
    throw new Error("Enable the Mainnet DEX and configure supported tokens with liquidity against wrapped GYDS to collect price history.");
  }
  return {
    chainId: MAINNET_CHAIN_ID,
    enabled: true,
    routerAddress: config.routerAddress,
    wrappedNativeAddress: config.wrappedNativeAddress,
    tokens,
  };
}

async function getConfig() {
  const [setting] = await db.select({ value: systemSettingsTable.value })
    .from(systemSettingsTable).where(eq(systemSettingsTable.key, MAINNET_DEX_KEY)).limit(1);
  if (!setting) throw new Error("Mainnet DEX has not been configured.");
  return readConfig(JSON.parse(setting.value));
}

export async function getConfiguredMainnetPriceToken(address?: string): Promise<MainnetPriceToken> {
  const config = await getConfig();
  const token = address
    ? config.tokens.find((item) => item.address.toLowerCase() === address.toLowerCase())
    : config.tokens.find((item) => item.symbol.toUpperCase() === "GYD");
  if (!token) {
    throw new Error(address
      ? "This token is not enabled in Mainnet DEX price settings. Add its contract address in Admin → Mainnet DEX."
      : "No GYD token is configured in Mainnet DEX price settings.");
  }
  return token;
}

async function rpcEndpoints() {
  const nodes = await db.select({ rpcUrl: networkNodesTable.rpcUrl })
    .from(networkNodesTable)
    .where(and(
      eq(networkNodesTable.isActive, true),
      inArray(networkNodesTable.type, ["main", "full", "lite", "rpc", "boost"]),
    ));
  const configured = [
    ...nodes.map((node) => node.rpcUrl),
    process.env.GYDS_MAINNET_RPC_URL,
    process.env.GYDS_MAINNET_RPC_URL_2,
    process.env.GYDS_REMOTE_RPC_URL,
    process.env.GYDS_REMOTE_RPC_URL_2,
    process.env.RPC_URL,
    process.env.RPC_URL_2,
    process.env.BOOSTNODE_RPC_URL,
    process.env.VITE_BOOSTNODE_RPC_URL,
    process.env.VITE_RPC_URL,
    process.env.VITE_RPC_URL_2,
  ];
  return [...new Set(configured.filter((url): url is string =>
    typeof url === "string" && /^https?:\/\//i.test(url),
  ))];
}

async function quoteMainnetToken(config: MainnetDexConfig, token: MainnetPriceToken) {
  const endpoints = await rpcEndpoints();
  let lastError: unknown;

  for (const endpoint of endpoints) {
    const provider = new JsonRpcProvider(endpoint, undefined, { batchMaxCount: 1 });
    try {
      const network = await withTimeout(provider.getNetwork(), "RPC timed out");
      if (network.chainId !== BigInt(MAINNET_CHAIN_ID)) continue;
      const router = new Contract(config.routerAddress, ROUTER_ABI, provider);
      const amounts = await withTimeout(
        router.getAmountsOut(parseUnits("1", token.decimals), [token.address, config.wrappedNativeAddress]),
        "DEX quote timed out",
      );
      const price = formatUnits(amounts[1], 18);
      if (!Number.isFinite(Number(price)) || Number(price) <= 0) throw new Error(`The DEX returned an invalid ${token.symbol}/GYDS quote.`);
      return { tokenAddress: token.address, price };
    } catch (error) {
      lastError = error;
    } finally {
      provider.destroy();
    }
  }

  throw new Error(lastError instanceof Error ? lastError.message : "No configured RPC could quote the Mainnet DEX.");
}

async function collectTokenSnapshot(config: MainnetDexConfig, token: MainnetPriceToken) {
  const sampledAt = new Date(Math.floor(Date.now() / SNAPSHOT_INTERVAL_MS) * SNAPSHOT_INTERVAL_MS);
  const [existing] = await db.select({ sampledAt: marketPriceSnapshotsTable.sampledAt })
    .from(marketPriceSnapshotsTable)
    .where(and(eq(marketPriceSnapshotsTable.tokenAddress, token.address), eq(marketPriceSnapshotsTable.sampledAt, sampledAt)))
    .limit(1);
  if (existing) return;

  const quote = await quoteMainnetToken(config, token);
  await db.insert(marketPriceSnapshotsTable).values({ ...quote, sampledAt }).onConflictDoNothing();
}

export async function collectMainnetPriceSnapshot(tokenAddress?: string) {
  const config = await getConfig();
  const token = tokenAddress
    ? config.tokens.find((item) => item.address.toLowerCase() === tokenAddress.toLowerCase())
    : config.tokens.find((item) => item.symbol.toUpperCase() === "GYD");
  if (!token) throw new Error(tokenAddress
    ? "This token is not enabled in Mainnet DEX price settings. Add its contract address in Admin → Mainnet DEX."
    : "No GYD token is configured in Mainnet DEX price settings.");
  await collectTokenSnapshot(config, token);
}

async function collectConfiguredSnapshots(logger?: MarketPriceLogger) {
  const config = await getConfig();
  await Promise.all(config.tokens.map(async (token) => {
    try {
      await collectTokenSnapshot(config, token);
    } catch (error) {
      logger?.warn({ err: error, tokenAddress: token.address, symbol: token.symbol }, "Mainnet token price snapshot failed");
    }
  }));
}

export function startMainnetPriceCollector(logger: MarketPriceLogger) {
  let collecting = false;
  const collect = async () => {
    if (collecting) return;
    collecting = true;
    try {
      await collectConfiguredSnapshots(logger);
    } catch (error) {
      logger.warn({ err: error }, "Mainnet price snapshots failed");
    } finally {
      collecting = false;
    }
  };

  void collect();
  const timer = setInterval(() => void collect(), SNAPSHOT_INTERVAL_MS);
  timer.unref();
  return () => clearInterval(timer);
}
