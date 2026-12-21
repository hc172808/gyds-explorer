import { Contract, JsonRpcProvider, formatUnits, isAddress, parseUnits } from "ethers";
import { and, eq, inArray } from "drizzle-orm";
import { db, marketPriceSnapshotsTable } from "@workspace/db";
import { networkNodesTable, systemSettingsTable } from "@workspace/db/schema";

const MAINNET_CHAIN_ID = 198282;
const MAINNET_DEX_KEY = "mainnet_dex_config";
const SNAPSHOT_INTERVAL_MS = 60_000;
const ROUTER_ABI = ["function getAmountsOut(uint256 amountIn,address[] path) view returns (uint256[] amounts)"];
const RPC_TIMEOUT_MS = 8_000;

interface MainnetDexConfig {
  chainId: number;
  enabled: boolean;
  routerAddress: string;
  wrappedNativeAddress: string;
  tokens: Array<{ address: string; symbol: string; decimals: number }>;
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
  const tokens = Array.isArray(config.tokens) ? config.tokens : [];
  const token = tokens.find((entry) => {
    if (!entry || typeof entry !== "object") return false;
    const symbol = (entry as Record<string, unknown>).symbol;
    return typeof symbol === "string" && symbol.trim().toUpperCase() === "GYD";
  }) as Record<string, unknown> | undefined;
  if (config.chainId !== MAINNET_CHAIN_ID || config.enabled !== true || typeof config.routerAddress !== "string" || !isAddress(config.routerAddress) ||
      typeof config.wrappedNativeAddress !== "string" || !isAddress(config.wrappedNativeAddress) ||
      !token || typeof token.address !== "string" || !isAddress(token.address) ||
      !Number.isInteger(token.decimals) || Number(token.decimals) < 0 || Number(token.decimals) > 36) {
    throw new Error("Enable the Mainnet DEX and configure a GYD token and wrapped GYDS pair to collect a price.");
  }
  return {
    chainId: MAINNET_CHAIN_ID,
    enabled: true,
    routerAddress: config.routerAddress,
    wrappedNativeAddress: config.wrappedNativeAddress,
    tokens: [{ address: token.address, symbol: "GYD", decimals: Number(token.decimals) }],
  };
}

async function getConfig() {
  const [setting] = await db.select({ value: systemSettingsTable.value })
    .from(systemSettingsTable).where(eq(systemSettingsTable.key, MAINNET_DEX_KEY)).limit(1);
  if (!setting) throw new Error("Mainnet DEX has not been configured.");
  return readConfig(JSON.parse(setting.value));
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

async function quoteMainnetGyd(config: MainnetDexConfig) {
  const token = config.tokens[0];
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
      if (!Number.isFinite(Number(price)) || Number(price) <= 0) throw new Error("The DEX returned an invalid GYD/GYDS quote.");
      return { tokenAddress: token.address.toLowerCase(), price };
    } catch (error) {
      lastError = error;
    } finally {
      provider.destroy();
    }
  }

  throw new Error(lastError instanceof Error ? lastError.message : "No configured RPC could quote the Mainnet DEX.");
}

export async function collectMainnetPriceSnapshot() {
  const config = await getConfig();
  const tokenAddress = config.tokens[0].address.toLowerCase();
  const now = new Date();
  const sampledAt = new Date(Math.floor(now.getTime() / SNAPSHOT_INTERVAL_MS) * SNAPSHOT_INTERVAL_MS);
  const [existing] = await db.select({ sampledAt: marketPriceSnapshotsTable.sampledAt })
    .from(marketPriceSnapshotsTable)
    .where(and(eq(marketPriceSnapshotsTable.tokenAddress, tokenAddress), eq(marketPriceSnapshotsTable.sampledAt, sampledAt)))
    .limit(1);
  if (existing) return;

  const quote = await quoteMainnetGyd(config);
  await db.insert(marketPriceSnapshotsTable).values({
    tokenAddress: quote.tokenAddress,
    sampledAt,
    price: quote.price,
  }).onConflictDoNothing();
}

export function startMainnetPriceCollector(logger: MarketPriceLogger) {
  let collecting = false;
  const collect = async () => {
    if (collecting) return;
    collecting = true;
    try {
      await collectMainnetPriceSnapshot();
    } catch (error) {
      logger.warn({ err: error }, "Mainnet GYD price snapshot failed");
    } finally {
      collecting = false;
    }
  };

  void collect();
  const timer = setInterval(() => void collect(), SNAPSHOT_INTERVAL_MS);
  timer.unref();
  return () => clearInterval(timer);
}
