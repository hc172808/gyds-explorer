import { afterEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => new Map<string, { value: string }>());
vi.mock("@workspace/db", () => ({ db: {
  select: () => ({ from: () => ({ where: () => ({ limit: async () => Array.from(store.values()) }) }) }),
  insert: () => ({ values: (row: { key: string; value: string }) => ({ onConflictDoUpdate: async () => { store.set(row.key, { value: row.value }); } }) }),
} }));
vi.mock("../../../../api-server/src/middlewares/requireAdmin", () => ({ requireAdmin: (req: any, res: any, next: () => void) => {
  if (!req.admin) { res.status(401).json({ error: "No token provided" }); return; }
  if (!["admin", "founder"].includes(req.admin.role)) { res.status(403).json({ error: "Admin access required" }); return; }
  next();
} }));
vi.mock("../../../../api-server/src/middlewares/requireFeatureEnabled", () => ({
  requireFeatureEnabled: () => (_req: unknown, _res: unknown, next: () => void) => next(),
}));
import router, { validateAdditionalNetworkRpcSettings, validateWalletRpcUrls } from "../../../../api-server/src/routes/system-settings";

async function request(method: "get" | "put", body?: unknown, role?: string) {
  let status = 200;
  let payload: any;
  const res = { status: (s: number) => { status = s; return res; }, json: (p: unknown) => { payload = p; }, setHeader: vi.fn() };
  const route = router.stack.find((layer: any) => layer.route?.path === "/wallet-rpc" && layer.route.methods[method])?.route;
  if (!route) throw new Error("Missing wallet RPC route");
  const req = { body, query: { network: "mainnet" }, admin: role ? { role, walletAddress: "0x6422D12BFADdEE5142BFaD21b3006a74D09017B1" } : undefined, log: { error: vi.fn() } };
  for (const layer of route.stack) {
    let nextCalled = false;
    await layer.handle(req, res, () => { nextCalled = true; });
    if (!nextCalled) break;
  }
  return { status, payload };
}

afterEach(() => store.clear());
describe("persistent wallet RPC API", () => {
  it("returns saved RPC URLs to unsigned users without admin metadata", async () => {
    const input = { network: "mainnet", rpcUrls: ["https://rpc.netlifegy.com", "https://rpc2.netlifegy.com"] };
    expect((await request("put", input, "admin")).status).toBe(200);
    expect(store.get("wallet_rpc_mainnet")?.value).toBe(JSON.stringify(input.rpcUrls));
    expect((await request("get")).payload).toEqual(input);
  });
  it("rejects changes from unsigned and non-admin callers", async () => {
    const input = { network: "mainnet", rpcUrls: ["https://rpc.netlifegy.com"] };
    expect((await request("put", input)).status).toBe(401);
    expect((await request("put", input, "user")).status).toBe(403);
    expect(store.size).toBe(0);
  });
  it("stores testnet URLs under a separate key", async () => {
    await request("put", { network: "testnet", rpcUrls: ["https://testnet.example.com"] }, "founder");
    expect(store.has("wallet_rpc_testnet")).toBe(true);
    expect(store.has("wallet_rpc_mainnet")).toBe(false);
  });
  it("rejects private or credential-bearing wallet URLs", () => {
    for (const url of ["http://127.0.0.1:8545", "https://localhost:8545", "https://192.168.1.10", "https://user:password@rpc.example.com", "https://node.internal", "https://172.16.1.1"]) {
      expect(() => validateWalletRpcUrls([url])).toThrow();
    }
    expect(validateWalletRpcUrls(["https://rpc.netlifegy.com", "https://rpc.netlifegy.com"])).toEqual(["https://rpc.netlifegy.com"]);
  });
  it("rejects invalid URLs before storing them", async () => {
    expect((await request("put", { network: "mainnet", rpcUrls: [] }, "admin")).status).toBe(400);
    expect(store.size).toBe(0);
  });
  it("validates additional EVM, Solana, and other network RPC entries", () => {
    const settings = validateAdditionalNetworkRpcSettings([
      { id: "bsc-mainnet", name: "BNB Smart Chain", family: "evm", networkId: "56", rpcUrls: ["https://bsc-rpc.example.com"] },
      { id: "solana-mainnet", name: "Solana Mainnet", family: "solana", networkId: "mainnet-beta", rpcUrls: ["https://solana-rpc.example.com"] },
    ]);
    expect(settings.map(({ id, family }) => [id, family])).toEqual([
      ["bsc-mainnet", "evm"],
      ["solana-mainnet", "solana"],
    ]);
    expect(() => validateAdditionalNetworkRpcSettings([
      { id: "bsc", name: "BNB", family: "evm", networkId: "not-a-chain-id", rpcUrls: ["https://rpc.example.com"] },
    ])).toThrow("EVM chain ID");
    expect(() => validateAdditionalNetworkRpcSettings([
      { id: "solana", name: "Solana", family: "solana", networkId: "", rpcUrls: ["http://127.0.0.1:8899"] },
    ])).toThrow();
  });
  it("stores additional network RPC settings only for admins", async () => {
    const body = { networks: [{ id: "bsc-mainnet", name: "BNB Smart Chain", family: "evm", networkId: "56", rpcUrls: ["https://bsc-rpc.example.com"] }] };
    const route = router.stack.find((layer: any) => layer.route?.path === "/additional-network-rpc" && layer.route.methods.put)?.route;
    expect(route).toBeTruthy();
    const invoke = async (role?: string) => {
      let status = 200;
      let payload: any;
      const res = { status: (code: number) => { status = code; return res; }, json: (data: unknown) => { payload = data; }, setHeader: vi.fn() };
      const req = { body, query: {}, admin: role ? { role, walletAddress: "0x6422D12BFADdEE5142BFaD21b3006a74D09017B1" } : undefined, log: { error: vi.fn() } };
      for (const layer of route.stack) {
        let nextCalled = false;
        await layer.handle(req, res, () => { nextCalled = true; });
        if (!nextCalled) break;
      }
      return { status, payload };
    };
    expect((await invoke("user")).status).toBe(403);
    expect(store.size).toBe(0);
    expect((await invoke("admin")).status).toBe(200);
    expect(store.get("additional_network_rpc_settings")?.value).toContain("bsc-mainnet");
  });
});
