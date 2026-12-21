import { numeric, pgTable, primaryKey, timestamp, varchar } from "drizzle-orm/pg-core";

export const marketPriceSnapshotsTable = pgTable("market_price_snapshots", {
  tokenAddress: varchar("token_address", { length: 42 }).notNull(),
  sampledAt: timestamp("sampled_at", { withTimezone: true }).notNull(),
  price: numeric("price", { precision: 78, scale: 36 }).notNull(),
}, (table) => [
  primaryKey({ columns: [table.tokenAddress, table.sampledAt] }),
]);

export type MarketPriceSnapshot = typeof marketPriceSnapshotsTable.$inferSelect;
