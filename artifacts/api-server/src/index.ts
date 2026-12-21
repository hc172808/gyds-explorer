import { createRequire } from "node:module";
import { pool } from "@workspace/db";
import app from "./app";
import { logger } from "./lib/logger";
import { startMainnetPriceCollector } from "./services/mainnet-price";

const { startNodeHealthMonitor } = createRequire(import.meta.url)(
  "../../../scripts/node-health-monitor.cjs",
) as {
  startNodeHealthMonitor: (options: {
    pool: typeof pool;
    logger: typeof logger;
    intervalMs?: number;
  }) => () => void;
};

if (!process.env.API_SECRET_KEY && !process.env.JWT_SECRET_KEY && !process.env.JWT_SECRET && !process.env.SESSION_SECRET) {
  logger.error("API_SECRET_KEY, JWT_SECRET_KEY, JWT_SECRET, or SESSION_SECRET environment variable is required. Set one in your Replit secrets.");
  process.exit(1);
}

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);
const host = process.env.API_HOST || "0.0.0.0";

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

app.listen(port, host, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  startNodeHealthMonitor({ pool, logger });
  startMainnetPriceCollector(logger);
  logger.info({ port, host }, "Server listening");
});
