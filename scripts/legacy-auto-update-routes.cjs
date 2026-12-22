const fs = require("node:fs");
const registerLegacyNodeRoutes = require("./legacy-node-routes.cjs");
const { startNodeHealthMonitor } = require("./node-health-monitor.cjs");

const SETTING_KEY = "auto_update_enabled";
const TIMER_FILE = "/etc/systemd/system/gyds-explorer-auto-update.timer";
const SCHEDULE = "15th of each month at 03:00";
const TIME_ZONE = "America/Guyana";
const MANUAL_UPDATE_KEY = "manual_update_request";
const MANUAL_UPDATE_TIMER_FILE = "/etc/systemd/system/gyds-explorer-update-request.timer";
const MANUAL_UPDATE_STATUSES = ["requested", "running", "succeeded", "failed"];

module.exports = function registerAutoUpdateRoutes({ app, pool, requireAdmin }) {
  const schedulerInstalled = () => fs.existsSync(TIMER_FILE);
  registerLegacyNodeRoutes({ app, pool, requireAdmin });
  startNodeHealthMonitor({
    pool,
    logger: {
      info(fields, message) { console.info(`[Node Monitor] ${message}`, fields); },
      warn(fields, message) { console.warn(`[Node Monitor] ${message}`, fields); },
    },
  });

  const apiRoot = (_req, res) => res.json({
    service: "GYDS Explorer API",
    status: "ok",
    health: "/api/health",
  });
  app.get("/", apiRoot);
  app.get("/api", apiRoot);

  app.get("/api/system/auto-update", requireAdmin, async (_req, res) => {
    try {
      const { rows } = await pool.query(
        "SELECT value, updated_at FROM system_settings WHERE key = $1 LIMIT 1",
        [SETTING_KEY],
      );
      const setting = rows[0];
      res.json({
        enabled: setting?.value === "true",
        schedulerInstalled: schedulerInstalled(),
        schedule: SCHEDULE,
        timeZone: TIME_ZONE,
        updatedAt: setting?.updated_at ? new Date(setting.updated_at).toISOString() : null,
      });
    } catch (err) {
      console.error("[Auto Update] Could not read setting:", err.message);
      res.status(500).json({ error: "Could not read automatic update settings" });
    }
  });

  app.put("/api/system/auto-update", requireAdmin, async (req, res) => {
    if (typeof req.body?.enabled !== "boolean") {
      res.status(400).json({ error: "enabled must be a boolean" });
      return;
    }
    if (!schedulerInstalled()) {
      res.status(503).json({
        error: "The monthly update timer is not installed on this server. Run the Ubuntu update script first.",
      });
      return;
    }

    try {
      const { rows } = await pool.query(
        `INSERT INTO system_settings (key, value, updated_at, updated_by)
         VALUES ($1, $2, NOW(), $3)
         ON CONFLICT (key) DO UPDATE
           SET value = EXCLUDED.value, updated_at = NOW(), updated_by = EXCLUDED.updated_by
         RETURNING value, updated_at`,
        [SETTING_KEY, String(req.body.enabled), req.admin?.walletAddress ?? null],
      );
      const setting = rows[0];
      console.info("[Auto Update] Monthly updates", setting.value === "true" ? "enabled" : "disabled");
      res.json({
        enabled: setting.value === "true",
        schedulerInstalled: schedulerInstalled(),
        schedule: SCHEDULE,
        timeZone: TIME_ZONE,
        updatedAt: new Date(setting.updated_at).toISOString(),
      });
    } catch (err) {
      console.error("[Auto Update] Could not save setting:", err.message);
      res.status(500).json({ error: "Could not update automatic update settings" });
    }
  });

  const runnerInstalled = () => fs.existsSync(MANUAL_UPDATE_TIMER_FILE);
  const manualUpdateResponse = (rawValue, updatedAt) => {
    let stored = {};
    try {
      const parsed = rawValue ? JSON.parse(rawValue) : {};
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) stored = parsed;
    } catch {
      stored = {};
    }
    const text = (value, max) => (typeof value === "string" && value ? value.slice(0, max) : null);
    return {
      runnerInstalled: runnerInstalled(),
      status: MANUAL_UPDATE_STATUSES.includes(stored.status) ? stored.status : "idle",
      requestedAt: text(stored.requestedAt, 40),
      requestedBy: text(stored.requestedBy, 42),
      startedAt: text(stored.startedAt, 40),
      finishedAt: text(stored.finishedAt, 40),
      fromCommit: text(stored.fromCommit, 40),
      toCommit: text(stored.toCommit, 40),
      message: text(stored.message, 500),
      updatedAt: updatedAt ? new Date(updatedAt).toISOString() : null,
    };
  };
  const readManualUpdate = async () => {
    const { rows } = await pool.query(
      "SELECT value, updated_at FROM system_settings WHERE key = $1 LIMIT 1",
      [MANUAL_UPDATE_KEY],
    );
    return rows[0];
  };

  app.get("/api/system/manual-update", requireAdmin, async (_req, res) => {
    try {
      const row = await readManualUpdate();
      res.set("Cache-Control", "no-store");
      res.json(manualUpdateResponse(row?.value, row?.updated_at));
    } catch (err) {
      console.error("[Manual Update] Could not read status:", err.message);
      res.status(500).json({ error: "Could not read update status." });
    }
  });

  app.post("/api/system/manual-update", requireAdmin, async (req, res) => {
    const body = req.body;
    if (body && (typeof body !== "object" || Array.isArray(body) || Object.keys(body).length > 0)) {
      res.status(400).json({ error: "This request does not accept any fields." });
      return;
    }
    if (!runnerInstalled()) {
      res.status(503).json({
        error: "The update runner is not installed on this server. Run sudo ./update.sh on the Ubuntu server first.",
      });
      return;
    }
    const requestedBy = req.admin?.walletAddress ?? null;
    const value = JSON.stringify({
      status: "requested",
      requestedAt: new Date().toISOString(),
      requestedBy,
      message: "Waiting for the server update runner.",
    });
    try {
      const { rows } = await pool.query(
        `INSERT INTO system_settings (key, value, updated_at, updated_by)
         VALUES ($1, $2, NOW(), $3)
         ON CONFLICT (key) DO UPDATE
           SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by
           WHERE NOT (
             (system_settings.value::jsonb->>'status' = 'requested'
               AND system_settings.updated_at > NOW() - INTERVAL '30 minutes')
             OR (system_settings.value::jsonb->>'status' = 'running'
               AND system_settings.updated_at > NOW() - INTERVAL '3 hours')
           )
         RETURNING value, updated_at`,
        [MANUAL_UPDATE_KEY, value, requestedBy],
      );
      res.set("Cache-Control", "no-store");
      if (!rows[0]) {
        const current = await readManualUpdate();
        res.status(409).json({
          error: "An update is already queued or running.",
          ...manualUpdateResponse(current?.value, current?.updated_at),
        });
        return;
      }
      console.info("[Manual Update] Admin requested Git update and rebuild", { by: requestedBy });
      res.status(202).json(manualUpdateResponse(rows[0].value, rows[0].updated_at));
    } catch (err) {
      console.error("[Manual Update] Could not queue update:", err.message);
      res.status(500).json({ error: "Could not queue the update." });
    }
  });
};
