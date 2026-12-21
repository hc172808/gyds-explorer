import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { eq, and, inArray } from "drizzle-orm";
import { db } from "@workspace/db";
import { featureGatesTable } from "@workspace/db/schema";
import { DEFAULT_FEATURE_GATES, type FeatureGateId } from "../lib/feature-gates";

function hasAdminSession(req: Request): boolean {
  const authorization = req.headers?.authorization;
  const jwtSecret = process.env.API_SECRET_KEY || process.env.JWT_SECRET_KEY || process.env.JWT_SECRET || process.env.SESSION_SECRET;
  if (!authorization?.startsWith("Bearer ") || !jwtSecret) return false;
  try {
    const payload = jwt.verify(authorization.slice("Bearer ".length), jwtSecret) as { role?: unknown };
    return payload.role === "admin" || payload.role === "founder";
  } catch {
    return false;
  }
}

export function requireFeatureEnabled(featureIds: FeatureGateId | readonly FeatureGateId[]) {
  const requiredIds = Array.isArray(featureIds) ? [...featureIds] : [featureIds];
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    if (hasAdminSession(req)) {
      next();
      return;
    }
    try {
      await db.insert(featureGatesTable)
        .values(DEFAULT_FEATURE_GATES.map((gate) => ({ ...gate, status: true })))
        .onConflictDoNothing();
      const enabled = await db.select({ id: featureGatesTable.id })
        .from(featureGatesTable)
        .where(and(inArray(featureGatesTable.id, requiredIds), eq(featureGatesTable.status, true)))
        .limit(requiredIds.length);
      if (enabled.length === 0) {
        res.status(404).json({ error: "This feature is unavailable." });
        return;
      }
      next();
    } catch (error) {
      req.log?.error({ err: error, featureIds: requiredIds }, "Feature availability check failed");
      res.status(503).json({ error: "Feature availability could not be verified." });
    }
  };
}
