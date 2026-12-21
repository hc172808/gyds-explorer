import { Router } from "express";
import { isAddress } from "ethers";
import { and, eq, gte, sql } from "drizzle-orm";
import { db, marketPriceSnapshotsTable } from "@workspace/db";
import { collectMainnetPriceSnapshot, getConfiguredMainnetPriceToken } from "../services/mainnet-price";

const router = Router();
const RANGE_MS = {
  "2m": 2 * 60_000,
  "5m": 5 * 60_000,
  "30m": 30 * 60_000,
  "1h": 60 * 60_000,
  "4h": 4 * 60 * 60_000,
  "6h": 6 * 60 * 60_000,
  "8h": 8 * 60 * 60_000,
  "24h": 24 * 60 * 60_000,
  "7d": 7 * 24 * 60 * 60_000,
  "30d": 30 * 24 * 60 * 60_000,
  "365d": 365 * 24 * 60 * 60_000,
  all: 0,
} as const;

type PriceRange = keyof typeof RANGE_MS;

router.get("/market-price-history", async (req, res) => {
  const range = typeof req.query.range === "string" && req.query.range in RANGE_MS
    ? req.query.range as PriceRange
    : "24h";
  const requestedAddress = typeof req.query.tokenAddress === "string" ? req.query.tokenAddress : undefined;
  const nativeAsset = req.query.asset === "native";
  if (req.query.asset !== undefined && req.query.asset !== "native") {
    res.status(400).json({ error: "Unsupported asset type." });
    return;
  }
  if (nativeAsset && requestedAddress) {
    res.status(400).json({ error: "Native asset history cannot include a token address." });
    return;
  }
  if (requestedAddress && !isAddress(requestedAddress)) {
    res.status(400).json({ error: "Enter a valid token contract address." });
    return;
  }

  try {
    const token = await getConfiguredMainnetPriceToken(requestedAddress);
    await collectMainnetPriceSnapshot(token.address);
    const [earliest] = await db.select({ sampledAt: sql<Date>`min(${marketPriceSnapshotsTable.sampledAt})` })
      .from(marketPriceSnapshotsTable)
      .where(eq(marketPriceSnapshotsTable.tokenAddress, token.address));
    const trackingStart = earliest?.sampledAt ? new Date(earliest.sampledAt) : new Date();
    const start = range === "all" ? trackingStart : new Date(Date.now() - RANGE_MS[range]);
    const rangeDurationMs = Math.max(60_000, Date.now() - start.getTime());
    const bucketSeconds = Math.max(60, Math.ceil(rangeDurationMs / (400 * 60_000)) * 60);
    const bucket = sql<Date>`to_timestamp(floor(extract(epoch from ${marketPriceSnapshotsTable.sampledAt}) / ${bucketSeconds}) * ${bucketSeconds})`;
    const rows = await db.select({
      timestamp: bucket,
      price: nativeAsset
        ? sql<string>`avg(1 / ${marketPriceSnapshotsTable.price})::text`
        : sql<string>`avg(${marketPriceSnapshotsTable.price})::text`,
    })
      .from(marketPriceSnapshotsTable)
      .where(and(
        eq(marketPriceSnapshotsTable.tokenAddress, token.address),
        gte(marketPriceSnapshotsTable.sampledAt, start),
      ))
      .groupBy(bucket)
      .orderBy(bucket);

    const points = rows.map((row) => ({
      timestamp: new Date(row.timestamp).toISOString(),
      price: row.price,
    }));
    res.setHeader("Cache-Control", "no-store");
    res.json({
      pair: nativeAsset ? `GYDS/${token.symbol}` : `${token.symbol}/GYDS`,
      tokenAddress: nativeAsset ? null : token.address,
      priceUnit: nativeAsset ? token.symbol : "GYDS",
      points,
      trackingSince: earliest?.sampledAt ? new Date(earliest.sampledAt).toISOString() : null,
      asOf: points.at(-1)?.timestamp ?? null,
    });
  } catch (error) {
    req.log.error({ err: error, range, tokenAddress: requestedAddress }, "Read Mainnet market price history error");
    res.status(503).json({
      error: error instanceof Error ? error.message : "Mainnet price history is unavailable.",
    });
  }
});

export default router;
