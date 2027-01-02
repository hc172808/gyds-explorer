import { afterEach, describe, expect, it, vi } from "vitest";
import { systemSettingsTable } from "@workspace/db/schema";
const state = vi.hoisted(() => ({ rows: [] as any[], verify: vi.fn(), insert: vi.fn() }));
vi.mock("@workspace/db", () => ({ db: {
  select: () => ({ from: (table: unknown) => ({ where: () => ({ limit: async () => table === systemSettingsTable ? [] : state.rows }) }) }),
  insert: () => ({ values: (row: unknown) => { state.insert(row); return { onConflictDoUpdate: () => ({ returning: async () => [row] }) }; } }),
} }));
vi.mock("../../../../api-server/src/lib/wallet-token", () => ({ verifyPublishedGyd: state.verify }));
vi.mock("../../../../api-server/src/routes/system-settings", () => ({
  defaultWalletRpcUrls: () => ["https://rpc.example.com"],
  validateWalletRpcUrls: (urls: string[]) => urls,
}));
vi.mock("../../../../api-server/src/middlewares/requireAdmin", () => ({ requireAdmin: (req: any, res: any, next: () => void) => {
  if (!req.admin) { res.status(401).json({ error: "Sign in" }); return; }
  next();
} }));
import router from "../../../../api-server/src/routes/coin-settings";
const address = "0x1111111111111111111111111111111111111111";
const body = { name: "GYD", decimals: 6, contractAddress: address, logoUrl: null, description: "GYD protocol" };
async function request(method: "get" | "put", path: string, input = body, symbol = "GYD", admin = true, network = "mainnet") {
  let status = 200; let payload: any;
  const res = { status: (s: number) => { status = s; return res; }, json: (p: any) => { payload = p; }, setHeader: vi.fn() };
  const route = router.stack.find((layer: any) => layer.route?.path === path && layer.route.methods[method])?.route;
  if (!route) throw new Error("Route not found");
  const req = { params: { symbol }, query: { network }, body: input, admin: admin ? { walletAddress: address } : undefined, log: { info: vi.fn(), error: vi.fn() } };
  for (const layer of route.stack) { let next = false; await layer.handle(req, res, () => { next = true; }); if (!next) break; }
  return { status, payload };
}
afterEach(() => { state.rows = []; vi.resetAllMocks(); vi.unstubAllEnvs(); });
describe("verified GYD publication", () => {
  it("does not let unsigned callers publish a token", async () => {
    expect((await request("put", "/:symbol", body, "GYD", false)).status).toBe(401);
    expect(state.insert).not.toHaveBeenCalled();
  });
  it("does not save GYD when on-chain validation fails", async () => {
    state.verify.mockRejectedValue(new Error("Wrong network"));
    expect((await request("put", "/:symbol")).status).toBe(422);
    expect(state.insert).not.toHaveBeenCalled();
  });
  it("persists the verified checksummed contract after admin approval", async () => {
    state.verify.mockResolvedValue({ address, name: "GYD", symbol: "GYD", decimals: 6, totalSupply: "0" });
    expect((await request("put", "/:symbol")).status).toBe(200);
    expect(state.insert).toHaveBeenCalledWith(expect.objectContaining({ contractAddress: address, decimals: 6 }));
  });
  it("never publishes native GYDS as an ERC-20", async () => {
    expect((await request("put", "/:symbol", { ...body, name: "GYDSChain", decimals: 18 }, "GYDS")).status).toBe(400);
    expect(state.insert).not.toHaveBeenCalled();
  });
  it("does not publish GYD with incorrect configured decimals", async () => {
    expect((await request("put", "/:symbol", { ...body, decimals: 18 })).status).toBe(400);
    expect(state.verify).not.toHaveBeenCalled();
  });
  it("publishes honest official-link status without inventing missing owner links", async () => {
    for (const key of ["OFFICIAL_WEBSITE_URL", "VITE_OFFICIAL_WEBSITE_URL", "OFFICIAL_DOCUMENTATION_URL", "OFFICIAL_SUPPORT_URL", "OFFICIAL_PRIVACY_URL"]) vi.stubEnv(key, "");
    vi.stubEnv("VITE_EXPLORER_URL", "https://explorer.netlifegy.com");
    vi.stubEnv("EXPLORER_URL", "");
    const result = await request("get", "/wallet-metadata");
    expect(result.status).toBe(200);
    expect(result.payload.officialLinks).toMatchObject({ website: null, documentation: null, support: null, privacy: null, terms: "https://explorer.netlifegy.com/terms" });
    expect(result.payload.officialLinksStatus).toContain("Incomplete");
  });
  it("keeps testnet metadata separate with no Mainnet token", async () => {
    const result = await request("get", "/wallet-metadata", body, "GYD", false, "testnet");
    expect(result.payload).toMatchObject({ chainId: 198281, nativeCurrency: { symbol: "TGYDS", decimals: 18 }, tokens: [] });
    expect(state.verify).not.toHaveBeenCalled();
  });
  it("omits a token that cannot be verified instead of claiming it is approved", async () => {
    state.rows = [{ contractAddress: address }]; state.verify.mockRejectedValue(new Error("Offline"));
    const result = await request("get", "/wallet-metadata");
    expect(result.payload.tokens).toEqual([]); expect(result.payload.tokenStatus).toContain("verification failed");
    expect(JSON.stringify(result.payload)).not.toContain(address);
  });
  it("includes exact supply and only public data for verified GYD", async () => {
    state.rows = [{ contractAddress: address }]; state.verify.mockResolvedValue({ address, name: "GYD", symbol: "GYD", decimals: 6, totalSupply: "12345678901234567890" });
    const result = await request("get", "/wallet-metadata");
    expect(result.payload.tokens[0]).toMatchObject({ address, totalSupply: "12345678901234567890" });
    expect(result.payload).not.toHaveProperty("admin"); expect(result.payload).not.toHaveProperty("privateRpc");
  });
});