import { Router } from "express";
import { db } from "@workspace/db";
import { networkNodesTable } from "@workspace/db/schema";
import { and, eq, inArray } from "drizzle-orm";
import { requireAdmin, type AdminRequest } from "../middlewares/requireAdmin";

const router = Router();
const NODE_TYPES = ["main", "full", "lite", "rpc", "boost", "validator", "boot"] as const;
const RPC_NODE_TYPES = ["main", "full", "lite", "rpc", "boost"] as const;
const KNOWN_GYDS_CHAIN_IDS = [198282, 198281] as const;
const PUBLIC_NODE_FIELDS = {
  id: networkNodesTable.id,
  name: networkNodesTable.name,
  type: networkNodesTable.type,
  status: networkNodesTable.status,
  isActive: networkNodesTable.isActive,
} as const;

// Accept any known GYDS chain when no explicit chain ID is configured so
// testnet (198281) and mainnet (198282) nodes both show their live status.
function expectedChainIds(): number[] {
  const configured = Number(
    process.env.GYDS_CHAIN_ID || process.env.CHAIN_ID || process.env.REPLIT_CHAIN_ID,
  );
  return Number.isSafeInteger(configured) && configured > 0
    ? [configured]
    : [...KNOWN_GYDS_CHAIN_IDS];
}

function validId(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function validUrl(value: unknown): value is string {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function validHttpUrl(value: unknown): value is string {
  if (!validUrl(value)) return false;
  return value.startsWith("http://") || value.startsWith("https://");
}

function firstHttpUrl(...values: Array<string | undefined>): string | undefined {
  return values.find((value) => typeof value === "string" && /^https?:\/\//i.test(value));
}

function validEnode(value: unknown): value is string {
  return typeof value === "string"
    && /^enode:\/\/[0-9a-fA-F]{128}@[^/\s:]+:\d+(?:\?.*)?$/.test(value.trim())
    && value.trim().length <= 65535;
}

async function discoverEnode(rpcUrl: string): Promise<{ enode?: string; error?: string }> {
  if (!validHttpUrl(rpcUrl)) {
    return { error: "Automatic enode discovery requires an HTTP(S) RPC URL." };
  }

  try {
    const response = await fetch(rpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", method: "admin_nodeInfo", params: [], id: 1 }),
      signal: AbortSignal.timeout(5000),
    });
    const payload = await response.json() as {
      result?: { enode?: unknown };
      error?: { message?: string };
    };
    const enode = payload.result?.enode;

    if (!response.ok || payload.error) {
      return {
        error: payload.error?.message || `RPC returned HTTP ${response.status}`,
      };
    }
    if (!validEnode(enode)) {
      return { error: "RPC returned no valid enode URL from admin_nodeInfo." };
    }
    return { enode: enode.trim() };
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : "RPC unreachable during enode discovery",
    };
  }
}

async function autoDiscoverEnode(values: Record<string, unknown>): Promise<string | null> {
  const rpcUrl = values.rpcUrl;
  if (typeof rpcUrl !== "string") return "An RPC URL is required for enode discovery.";

  const result = await discoverEnode(rpcUrl);
  if (!result.enode) {
    return result.error || "Could not discover the node enode URL.";
  }
  values.enode = result.enode;
  return null;
}

function nodeValues(body: Record<string, unknown>, partial = false) {
  const values: Record<string, unknown> = {};

  if (!partial || "name" in body) {
    if (typeof body.name !== "string" || !body.name.trim() || body.name.trim().length > 255) {
      return { error: "name is required and must be at most 255 characters" };
    }
    values.name = body.name.trim();
  }
  if (!partial || "type" in body) {
    if (typeof body.type !== "string" || !NODE_TYPES.includes(body.type as typeof NODE_TYPES[number])) {
      return { error: "type must be one of: main, full, lite, rpc, boost, validator, boot" };
    }
    values.type = body.type;
  }
  if (!partial || "rpcUrl" in body) {
    if (!validUrl(body.rpcUrl) || body.rpcUrl.length > 2048) {
      return { error: "rpcUrl must be a valid HTTP(S) or WebSocket URL" };
    }
    values.rpcUrl = body.rpcUrl.trim();
  }
  if ("enode" in body) {
    if (body.enode !== null && (typeof body.enode !== "string" || body.enode.length > 65535)) {
      return { error: "enode must be a string or null" };
    }
    const enode = typeof body.enode === "string" ? body.enode.trim() : null;
    if (enode && !validEnode(enode)) {
      return { error: "enode must be a valid enode:// URL" };
    }
    values.enode = enode || null;
  }
  if ("isActive" in body) {
    if (typeof body.isActive !== "boolean") return { error: "isActive must be a boolean" };
    values.isActive = body.isActive;
  }
  return { values };
}

// Public consumers only see active RPC-capable nodes so the wallet can read balances.
router.get("/", async (req, res) => {
  try {
    res.json(await db.select(PUBLIC_NODE_FIELDS).from(networkNodesTable)
      .where(and(eq(networkNodesTable.isActive, true), inArray(networkNodesTable.type, RPC_NODE_TYPES)))
      .orderBy(networkNodesTable.name));
  } catch (err) {
    req.log.error({ err }, "Fetch public nodes error");
    res.status(500).json({ error: "Internal server error" });
  }
});

// Admin view includes disconnected nodes.
router.get("/admin", requireAdmin, async (req, res) => {
  try {
    res.json(await db.select().from(networkNodesTable).orderBy(networkNodesTable.name));
  } catch (err) {
    req.log.error({ err }, "Fetch nodes error");
    res.status(500).json({ error: "Internal server error" });
  }
});

async function readNodeHealth(node: typeof networkNodesTable.$inferSelect) {
  const rpcUrl = new URL(node.rpcUrl);
  const request = async (method: string) => {
    const response = await fetch(rpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", method, params: [], id: method }),
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const payload = await response.json() as { result?: unknown; error?: { message?: string } };
    if (payload.error) throw new Error(payload.error.message || `${method} failed`);
    return payload.result;
  };

  const [chainIdResult, blockResult, syncResult, peerResult, infoResult] = await Promise.allSettled([
    request("eth_chainId"),
    request("eth_blockNumber"),
    request("eth_syncing"),
    request("net_peerCount"),
    request("admin_nodeInfo"),
  ]);
  const chainIds = expectedChainIds();
  const chainId = chainIdResult.status === "fulfilled" && typeof chainIdResult.value === "string"
    ? Number.parseInt(chainIdResult.value, 16)
    : null;
  const blockNumber = blockResult.status === "fulfilled" && typeof blockResult.value === "string"
    ? Number.parseInt(blockResult.value, 16)
    : null;
  const syncingValue = syncResult.status === "fulfilled" ? syncResult.value : null;
  const syncInfo = syncingValue && typeof syncingValue === "object"
    ? syncingValue as { currentBlock?: string; highestBlock?: string }
    : null;
  const peerCount = peerResult.status === "fulfilled" && typeof peerResult.value === "string"
    ? Number.parseInt(peerResult.value, 16)
    : null;
  const liveEnode = infoResult.status === "fulfilled" && infoResult.value && typeof infoResult.value === "object"
    ? (infoResult.value as { enode?: unknown }).enode
    : null;
  const enode = typeof liveEnode === "string" && validEnode(liveEnode) ? liveEnode.trim() : node.enode;
  const advertisedHost = enode?.match(/^enode:\/\/[0-9a-fA-F]{128}@([^/:?]+)/)?.[1] || null;
  const host = advertisedHost || rpcUrl.hostname;
  const chainIdMatches = chainId !== null && chainIds.includes(chainId);
  const connected = node.isActive && chainIdMatches && blockNumber !== null;

  return {
    id: node.id,
    connected,
    chainId,
    blockNumber,
    syncing: syncInfo ? true : syncResult.status === "fulfilled" ? false : null,
    syncCurrentBlock: syncInfo?.currentBlock ? Number.parseInt(syncInfo.currentBlock, 16) : null,
    syncHighestBlock: syncInfo?.highestBlock ? Number.parseInt(syncInfo.highestBlock, 16) : null,
    peerCount,
    enode: enode || null,
    ip: host,
    error: connected ? null : chainId !== null && !chainIdMatches
      ? `Wrong chain ID ${chainId}; expected ${chainIds.join(" or ")}`
      : chainIdResult.status === "rejected" ? chainIdResult.reason instanceof Error ? chainIdResult.reason.message : "RPC unavailable" : "Node is not responding on the expected chain",
    checkedAt: new Date().toISOString(),
  };
}

router.get("/admin/health", requireAdmin, async (req: AdminRequest, res) => {
  try {
    const nodes = await db.select().from(networkNodesTable).orderBy(networkNodesTable.name);
    const health = await Promise.all(nodes.map(async (node) => {
      if (!node.isActive) return { id: node.id, connected: false, syncing: null, syncCurrentBlock: null, syncHighestBlock: null, blockNumber: null, chainId: null, peerCount: null, enode: node.enode, ip: node.enode?.match(/^enode:\/\/[0-9a-fA-F]{128}@([^/:?]+)/)?.[1] || new URL(node.rpcUrl).hostname, error: "Node is disabled", checkedAt: new Date().toISOString() };
      try {
        return await readNodeHealth(node);
      } catch (error) {
        return { id: node.id, connected: false, syncing: null, syncCurrentBlock: null, syncHighestBlock: null, blockNumber: null, chainId: null, peerCount: null, enode: node.enode, ip: node.enode?.match(/^enode:\/\/[0-9a-fA-F]{128}@([^/:?]+)/)?.[1] || new URL(node.rpcUrl).hostname, error: error instanceof Error ? error.message : "Node health check failed", checkedAt: new Date().toISOString() };
      }
    }));
    // Keep the stored status aligned with the live probe even if the worker is down.
    const statusById = new Map(nodes.map((node) => [node.id, node.status]));
    const stale = health.filter((entry) => statusById.get(entry.id) !== (entry.connected ? "connected" : "disconnected"));
    await Promise.allSettled(stale.map((entry) => db.update(networkNodesTable)
      .set({ status: entry.connected ? "connected" : "disconnected", updatedAt: new Date() })
      .where(eq(networkNodesTable.id, entry.id))));
    res.setHeader("Cache-Control", "no-store");
    res.json(health);
  } catch (err) {
    req.log.error({ err }, "Fetch live node health error");
    res.status(500).json({ error: "Internal server error" });
  }
});

// Probe an RPC from the server so localhost and private-network node URLs work.
router.post("/ping", requireAdmin, async (req: AdminRequest, res) => {
  const rpcUrl = req.body?.rpcUrl;
  if (!validHttpUrl(rpcUrl)) {
    res.status(400).json({ ok: false, error: "rpcUrl must be a valid HTTP(S) URL" });
    return;
  }
  const started = Date.now();
  try {
    const request = (method: string) => fetch(rpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", method, params: [], id: 1 }),
      signal: AbortSignal.timeout(5000),
    });
    const [chainResponse, blockResponse] = await Promise.all([request("eth_chainId"), request("eth_blockNumber")]);
    const [chain, block] = await Promise.all([chainResponse.json(), blockResponse.json()]) as [
      { result?: string; error?: { message?: string } },
      { result?: string; error?: { message?: string } },
    ];
    if (!chainResponse.ok || !blockResponse.ok || chain.error || block.error) {
      res.json({ ok: false, error: chain.error?.message || block.error?.message || "RPC request failed" });
      return;
    }
    const chainId = Number.parseInt(chain.result || "", 16);
    if (!Number.isFinite(chainId)) {
      res.json({ ok: false, error: "RPC returned no chain ID" });
      return;
    }
    const chainIds = expectedChainIds();
    const blockNumber = block.result ? Number.parseInt(block.result, 16) : undefined;
    if (!chainIds.includes(chainId)) {
      res.json({
        ok: false,
        chainId,
        blockNumber,
        latencyMs: Date.now() - started,
        error: `Wrong chain ID: expected ${chainIds.join(" or ")}, received ${chainId}`,
      });
      return;
    }
    res.json({
      ok: true,
      chainId,
      blockNumber,
      latencyMs: Date.now() - started,
    });
  } catch (err) {
    res.json({ ok: false, error: err instanceof Error ? err.message : "RPC unreachable" });
  }
});

// Persist the two explorer RPC endpoints and bootnode setting in the same
// server-side node catalog used by the public RPC proxy.
router.get("/runtime-settings", requireAdmin, (_req, res) => {
  const configuredMode = (
    process.env.GYDS_RPC_MODE ||
    process.env.NODE_CONNECTION_MODE ||
    "auto"
  ).trim().toLowerCase();
  const connectionMode = configuredMode === "local"
    ? "server"
    : configuredMode === "remote"
      ? "remote"
      : "auto";
  const localRpc = firstHttpUrl(
    process.env.GYDS_LOCAL_RPC_URL,
    process.env.REPLIT_RPC_URL,
    process.env.LOCAL_RPC_URL,
    process.env.RPC_LOCAL_URL,
  ) || "http://127.0.0.1:8545";
  const remotePrimary = firstHttpUrl(
    process.env.GYDS_REMOTE_RPC_URL,
    process.env.RPC_URL,
    process.env.VITE_RPC_URL,
  ) || "";
  const remoteSecondary = firstHttpUrl(
    process.env.GYDS_REMOTE_RPC_URL_2,
    process.env.RPC_URL_2,
    process.env.BOOSTNODE_RPC_URL,
    process.env.VITE_BOOSTNODE_RPC_URL,
    process.env.VITE_RPC_URL_2,
  ) || "";

  res.json({
    primaryRpc: connectionMode === "server" ? localRpc : remotePrimary,
    boostnodeRpc: remoteSecondary,
    bootnodeEnode: process.env.GYDS_BOOTNODE_ENODE || process.env.BOOTNODE_ENODE || "",
    connectionMode,
  });
});

router.put("/runtime-settings", requireAdmin, async (req: AdminRequest, res) => {
  const { primaryRpc, bootnodeEnode } = req.body ?? {};
  const boostnodeRpc = req.body?.boostnodeRpc ?? req.body?.secondaryRpc;
  if (!validHttpUrl(primaryRpc) || !validHttpUrl(boostnodeRpc)) {
    res.status(400).json({ error: "primaryRpc and boostnodeRpc must be valid HTTP(S) URLs" });
    return;
  }
  if (bootnodeEnode !== undefined && bootnodeEnode !== null && typeof bootnodeEnode !== "string") {
    res.status(400).json({ error: "bootnodeEnode must be a string or null" });
    return;
  }

  try {
    const settings = [
      { name: "Explorer Primary RPC", type: "rpc" as const, rpcUrl: primaryRpc.trim(), enode: null, isActive: true },
      { name: "Explorer Boost Node", type: "boost" as const, rpcUrl: boostnodeRpc.trim(), enode: null, isActive: true },
      {
        name: "Explorer Bootnode",
        type: "boot" as const,
        rpcUrl: primaryRpc.trim(),
        enode: typeof bootnodeEnode === "string" && bootnodeEnode.trim() ? bootnodeEnode.trim() : null,
        isActive: typeof bootnodeEnode === "string" && Boolean(bootnodeEnode.trim()),
      },
    ];

    for (const setting of settings) {
      let existing = await db.query.networkNodesTable.findFirst({
        where: (table, operators) => operators.eq(table.name, setting.name),
      });
      // Rename the earlier secondary-RPC record in place when upgrading.
      if (!existing && setting.name === "Explorer Boost Node") {
        existing = await db.query.networkNodesTable.findFirst({
          where: (table, operators) => operators.eq(table.name, "Explorer Secondary RPC"),
        });
      }
      if (existing) {
        await db.update(networkNodesTable)
          .set({ ...setting, status: "disconnected", updatedAt: new Date() })
          .where(eq(networkNodesTable.id, existing.id));
      } else {
        await db.insert(networkNodesTable).values(setting);
      }
    }
    req.log.info({ by: req.admin!.walletAddress }, "Explorer runtime node settings updated");
    res.json({ success: true, settings });
  } catch (err) {
    req.log.error({ err }, "Update runtime node settings error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/", requireAdmin, async (req: AdminRequest, res) => {
  try {
    const result = nodeValues(req.body as Record<string, unknown>);
    if ("error" in result) {
      res.status(400).json({ error: result.error });
      return;
    }
    if (result.values.type === "boot" && !result.values.enode) {
      const discoveryError = await autoDiscoverEnode(result.values);
      if (discoveryError) {
        res.status(422).json({
          error: `Could not automatically discover this node's enode URL: ${discoveryError}`,
          hint: "Enable admin_nodeInfo only on a trusted/private RPC endpoint, or paste the enode URL manually.",
        });
        return;
      }
    }
    const [node] = await db.insert(networkNodesTable).values(result.values as typeof networkNodesTable.$inferInsert).returning();
    req.log.info({ id: node.id, by: req.admin!.walletAddress }, "Network node created");
    res.status(201).json(node);
  } catch (err: any) {
    if (err?.code === "23505") {
      res.status(409).json({ error: "A node with this name already exists" });
      return;
    }
    req.log.error({ err }, "Create node error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.put("/:id", requireAdmin, async (req: AdminRequest, res) => {
  try {
    const id = validId(req.params.id);
    if (!id) {
      res.status(400).json({ error: "Invalid node id" });
      return;
    }
    const [existingNode] = await db.select({
      rpcUrl: networkNodesTable.rpcUrl,
      enode: networkNodesTable.enode,
      type: networkNodesTable.type,
    }).from(networkNodesTable).where(eq(networkNodesTable.id, id));
    if (!existingNode) {
      res.status(404).json({ error: "Node not found" });
      return;
    }
    const result = nodeValues(req.body as Record<string, unknown>, true);
    if ("error" in result) {
      res.status(400).json({ error: result.error });
      return;
    }
    if (Object.keys(result.values).length === 0) {
      res.status(400).json({ error: "At least one node field must be provided" });
      return;
    }
    const effectiveType = typeof result.values.type === "string"
      ? result.values.type
      : existingNode.type;
    if (
      effectiveType === "boot" &&
      !result.values.enode &&
      ("enode" in result.values || !existingNode.enode)
    ) {
      const rpcUrl = result.values.rpcUrl ?? existingNode.rpcUrl;
      result.values.rpcUrl = rpcUrl;
      const discoveryError = await autoDiscoverEnode(result.values);
      if (discoveryError) {
        res.status(422).json({
          error: `Could not automatically discover this node's enode URL: ${discoveryError}`,
          hint: "Enable admin_nodeInfo only on a trusted/private RPC endpoint, or paste the enode URL manually.",
        });
        return;
      }
    }
    const [node] = await db.update(networkNodesTable)
      .set({ ...result.values, updatedAt: new Date() } as typeof networkNodesTable.$inferInsert)
      .where(eq(networkNodesTable.id, id))
      .returning();
    if (!node) {
      res.status(404).json({ error: "Node not found" });
      return;
    }
    req.log.info({ id, by: req.admin!.walletAddress }, "Network node updated");
    res.json(node);
  } catch (err: any) {
    if (err?.code === "23505") {
      res.status(409).json({ error: "A node with this name already exists" });
      return;
    }
    req.log.error({ err }, "Update node error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.put("/:id/toggle", requireAdmin, async (req: AdminRequest, res) => {
  try {
    const id = validId(req.params.id);
    if (!id) {
      res.status(400).json({ error: "Invalid node id" });
      return;
    }
    if (typeof req.body?.isActive !== "boolean") {
      res.status(400).json({ error: "isActive must be a boolean" });
      return;
    }
    const [node] = await db.update(networkNodesTable)
      .set({ isActive: req.body.isActive, status: "disconnected", updatedAt: new Date() })
      .where(eq(networkNodesTable.id, id))
      .returning();
    if (!node) {
      res.status(404).json({ error: "Node not found" });
      return;
    }
    req.log.info({ id, isActive: node.isActive, by: req.admin!.walletAddress }, "Network node toggled");
    res.json(node);
  } catch (err) {
    req.log.error({ err }, "Toggle node error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.delete("/:id", requireAdmin, async (req: AdminRequest, res) => {
  try {
    const id = validId(req.params.id);
    if (!id) {
      res.status(400).json({ error: "Invalid node id" });
      return;
    }
    const [node] = await db.delete(networkNodesTable).where(eq(networkNodesTable.id, id)).returning({ id: networkNodesTable.id });
    if (!node) {
      res.status(404).json({ error: "Node not found" });
      return;
    }
    req.log.info({ id, by: req.admin!.walletAddress }, "Network node deleted");
    res.json({ success: true });
  } catch (err) {
    req.log.error({ err }, "Delete node error");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
