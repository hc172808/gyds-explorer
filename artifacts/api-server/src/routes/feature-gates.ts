import { Router } from "express";
import { db } from "@workspace/db";
import { featureGatesTable } from "@workspace/db/schema";
import { eq } from "drizzle-orm";
import { requireAdmin, type AdminRequest } from "../middlewares/requireAdmin";
import { DEFAULT_FEATURE_GATES, FEATURE_GATE_IDS } from "../lib/feature-gates";

const router = Router();

async function ensureFeatureGates() {
  await db.insert(featureGatesTable)
    .values(DEFAULT_FEATURE_GATES.map((gate) => ({ ...gate, status: true })))
    .onConflictDoNothing();
}

// Public clients receive only the enabled IDs needed to hide disabled functionality.
router.get("/", async (req, res) => {
  try {
    await ensureFeatureGates();
    const enabled = await db.select({ id: featureGatesTable.id })
      .from(featureGatesTable)
      .where(eq(featureGatesTable.status, true));
    res.setHeader("Cache-Control", "no-store");
    res.json({ enabledFeatureIds: enabled.map(({ id }) => id).filter((id) => FEATURE_GATE_IDS.has(id)) });
  } catch (err) {
    req.log.error({ err }, "Fetch enabled feature IDs error");
    res.status(503).json({ error: "Feature availability could not be verified." });
  }
});

// Full gate configuration is available only to verified admins.
router.get("/admin", requireAdmin, async (req, res) => {
  try {
    await ensureFeatureGates();
    const gates = await db.select().from(featureGatesTable).orderBy(featureGatesTable.name);
    res.setHeader("Cache-Control", "no-store");
    res.json(gates.filter(({ id }) => FEATURE_GATE_IDS.has(id)));
  } catch (err) {
    req.log.error({ err }, "Fetch admin feature gates error");
    res.status(503).json({ error: "Feature settings could not be loaded." });
  }
});

router.put("/:id", requireAdmin, async (req: AdminRequest, res) => {
  try {
    const id = String(req.params.id);
    const { status } = req.body as { status?: boolean };
    if (!FEATURE_GATE_IDS.has(id)) {
      res.status(404).json({ error: "Feature gate not found" });
      return;
    }
    if (typeof status !== "boolean") {
      res.status(400).json({ error: "status must be a boolean" });
      return;
    }

    await ensureFeatureGates();
    const rows = await db.update(featureGatesTable)
      .set({ status, updatedAt: new Date(), updatedBy: req.admin!.walletAddress })
      .where(eq(featureGatesTable.id, id))
      .returning();
    if (rows.length === 0) {
      res.status(404).json({ error: "Feature gate not found" });
      return;
    }

    req.log.info({ id, status, by: req.admin!.walletAddress }, "Feature gate toggled");
    res.setHeader("Cache-Control", "no-store");
    res.json(rows[0]);
  } catch (err) {
    req.log.error({ err }, "Toggle feature gate error");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
