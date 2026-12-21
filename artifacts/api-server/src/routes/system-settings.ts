import { existsSync } from "node:fs";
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
