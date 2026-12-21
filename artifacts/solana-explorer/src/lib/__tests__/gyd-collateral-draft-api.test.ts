import { afterEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => new Map<string, { value: string; updatedAt: Date }>());
vi.mock("@workspace/db", () => ({ db: {
  select: () => ({ from: () => ({ where: () => ({ limit: async () => Array.from(store.values()) }) }) }),
  insert: () => ({ values: (row: { key: string; value: string; updatedAt: Date }) => ({ onConflictDoUpdate: async () => { store.set(row.key, { value: row.value, updatedAt: row.updatedAt }); } }) }),
} }));
vi.mock("../../../../api-server/src/middlewares/requireAdmin", () => ({ requireAdmin: (req: any, res: any, next: () => void) => {
  if (!req.admin) { res.status(401).json({ error: "No token provided" }); return; }
  if (!["admin", "founder"].includes(req.admin.role)) { res.status(403).json({ error: "Admin access required" }); return; }
  next();
} }));
import router from "../../../../api-server/src/routes/system-settings";

const validDraft = {
  tokenAddress: "0x0000000000000000000000000000000000000001",
  tokenDecimals: "6",
  tokenSourceUrl: "https://explorer.example/token/0x0000000000000000000000000000000000000001",
  feedAddress: "0x0000000000000000000000000000000000000002",
  feedDecimals: "8",
  feedMaxAgeSeconds: "3600",
  feedSourceUrl: "https://docs.example/feeds/usdt-usd",
  timelockAddress: "0x0000000000000000000000000000000000000003",
  emergencyPauserAddress: "0x0000000000000000000000000000000000000004",
  haircutBps: "500",
  allocationBps: "10000",
  maxDeposit: "1000000",
  maxMint: "500000",
  auditUrl: "https://audit.example/report",
  custodyPolicyUrl: "https://docs.example/custody",
  redemptionPolicyUrl: "https://docs.example/redemption",
};

async function request(method: "get" | "put", body?: unknown, role?: string) {
  let status = 200;
  let payload: any;
  const res = { status: (code: number) => { status = code; return res; }, json: (value: unknown) => { payload = value; }, setHeader: vi.fn() };
  const route = router.stack.find((layer: any) => layer.route?.path === "/gyd-collateral-draft" && layer.route.methods[method])?.route;
  if (!route) throw new Error("Missing GYD collateral draft route");
  const req = { body, admin: role ? { role, walletAddress: "0x0000000000000000000000000000000000000005" } : undefined, log: { error: vi.fn(), info: vi.fn() } };
  for (const layer of route.stack) {
    let nextCalled = false;
    await layer.handle(req, res, () => { nextCalled = true; });
    if (!nextCalled) break;
  }
  return { status, payload };
}

afterEach(() => store.clear());

describe("admin-only GYD collateral draft API", () => {
  it("requires admin authorization for reads and writes", async () => {
    expect((await request("get")).status).toBe(401);
    expect((await request("put", validDraft)).status).toBe(401);
    expect((await request("put", validDraft, "user")).status).toBe(403);
    expect(store.size).toBe(0);
  });

  it("stores a fixed-chain draft without turning it into live oracle data", async () => {
    const saved = await request("put", validDraft, "admin");
    expect(saved.status).toBe(200);
    expect(saved.payload).toMatchObject({ chainId: 198282, status: "draft", tokenDecimals: "6", feedDecimals: "8" });
    expect(saved.payload.price).toBeUndefined();
    expect(saved.payload.enabled).toBeUndefined();
    expect(store.has("gyd_collateral_oracle_draft")).toBe(true);
    expect(JSON.parse(store.get("gyd_collateral_oracle_draft")!.value)).not.toHaveProperty("status");

    const read = await request("get", undefined, "founder");
    expect(read.status).toBe(200);
    expect(read.payload).toMatchObject({ ...validDraft, chainId: 198282, status: "draft" });
  });

  it("rejects malformed addresses, non-HTTPS evidence, and out-of-range values", async () => {
    for (const body of [
      { ...validDraft, tokenAddress: "0x123" },
      { ...validDraft, tokenSourceUrl: "http://explorer.example/token" },
      { ...validDraft, feedMaxAgeSeconds: "2592001" },
      { ...validDraft, tokenDecimals: "19" },
      { ...validDraft, allocationBps: "0" },
      { ...validDraft, maxMint: "0" },
      { ...validDraft, maxDeposit: "9".repeat(78) },
      { ...validDraft, enabled: true },
      { ...validDraft, chainId: 1 },
    ]) {
      expect((await request("put", body, "admin")).status).toBe(400);
    }
    expect(store.size).toBe(0);
  });

  it("allows incomplete drafts without substituting mock token or feed addresses", async () => {
    const result = await request("put", { tokenAddress: "", feedAddress: "" }, "admin");
    expect(result.status).toBe(200);
    expect(result.payload.tokenAddress).toBe("");
    expect(result.payload.feedAddress).toBe("");
    expect(result.payload.status).toBe("draft");
  });
});
