import { afterEach, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";

vi.mock("../../../../api-server/node_modules/@workspace/db/src/index.ts", () => ({ db: { select: () => { throw new Error("Catalog unavailable"); } } }));
import router from "../../../../api-server/src/routes/rpc";

async function request(body: unknown, headers: Record<string, string> = {}) {
  let status = 200;
  let payload: any;
  const response = { status: (value: number) => { status = value; return response; }, json: (value: unknown) => { payload = value; return response; } };
  const handler = router.stack[0]?.route?.stack[0]?.handle;
  if (!handler) throw new Error("RPC handler missing");
  await handler({ body, query: { network: "mainnet" }, headers } as Request, response as unknown as Response, () => undefined);
  return { status, payload };
}

afterEach(() => vi.unstubAllGlobals());

describe("wallet RPC proxy requests", () => {
  it("accepts grouped chain and balance reads and preserves their IDs", async () => {
    vi.stubGlobal("fetch", vi.fn(async (_url, init) => {
      const rpc = JSON.parse(init.body);
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: rpc.method === "eth_chainId" ? "0x03068A" : "0xde0b6b3a7640000" }));
    }));
    const result = await request([
      { method: "eth_chainId", id: 7 },
      { method: "eth_getBalance", params: ["0x6422D12BFADdEE5142BFaD21b3006a74D09017B1", "latest"], id: 8 },
    ]);
    expect(result.status).toBe(200);
    expect(result.payload).toEqual([
      { jsonrpc: "2.0", id: 7, result: "0x03068A" },
      { jsonrpc: "2.0", id: 8, result: "0xde0b6b3a7640000" },
    ]);
  });

  it("keeps disabled wallet signing methods blocked inside a batch", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    const result = await request([{ method: "eth_sendTransaction", params: [], id: 9 }]);
    expect(result.payload[0].error.code).toBe(-32601);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("rejects empty and oversized batches", async () => {
    expect((await request([])).status).toBe(400);
    expect((await request(Array.from({ length: 21 }, () => ({ method: "eth_chainId" })))).status).toBe(400);
  });

  it("does not forward the hosted fallback into itself", async () => {
    const fetcher = vi.fn(async (_url: RequestInfo | URL) => { throw new Error("offline"); });
    vi.stubGlobal("fetch", fetcher);
    await request({ method: "eth_chainId", id: 1 }, { host: "app.netlifegy.com" });
    expect(fetcher.mock.calls.every(([url]) => String(url) !== "https://app.netlifegy.com/api/rpc")).toBe(true);
    expect(fetcher).toHaveBeenCalled();
  });
});