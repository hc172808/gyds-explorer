import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchWalletRpcSettings, saveWalletRpcSettings } from "../networkApi";
import { addGydsNetwork, GYDS_NETWORK, type EthereumProvider } from "../wallet";

afterEach(() => vi.unstubAllGlobals());

describe("admin wallet RPC settings", () => {
  it("uses newly fetched admin URLs in wallet imports rather than the default URL", async () => {
    const rpcUrls = ["https://rpc.example.com", "https://fallback.example.com"];
    const fetcher = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      if (!init?.body) return new Response(JSON.stringify({ network: "mainnet", rpcUrls }));
      return new Response(JSON.stringify({ result: JSON.parse(String(init.body)).method === "eth_chainId" ? "0x3068a" : "0x10" }));
    });
    vi.stubGlobal("fetch", fetcher);
    const provider: EthereumProvider = { request: vi.fn(async ({ method }) => {
      if (method === "eth_chainId") return "0x1";
      if (method === "wallet_switchEthereumChain") throw Object.assign(new Error("Unknown chain"), { code: 4902 });
      return null;
    }) };
    const settings = await fetchWalletRpcSettings("mainnet");
    await addGydsNetwork(settings.rpcUrls, GYDS_NETWORK, provider);
    expect(provider.request).toHaveBeenCalledWith({ method: "wallet_addEthereumChain", params: [expect.objectContaining({ rpcUrls })] });
    expect(fetcher).toHaveBeenCalledWith("/api/system/wallet-rpc?network=mainnet", { cache: "no-store" });
  });

  it("sends a protected save for the selected network", async () => {
    vi.stubGlobal("localStorage", { getItem: () => "test-token" });
    const input = { network: "testnet" as const, rpcUrls: ["https://testnet.example.com"] };
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify(input)));
    vi.stubGlobal("fetch", fetcher);
    expect(await saveWalletRpcSettings(input)).toEqual(input);
    expect(fetcher).toHaveBeenCalledWith("/api/system/wallet-rpc", { method: "PUT", headers: { Authorization: "Bearer test-token", "Content-Type": "application/json" }, body: JSON.stringify(input) });
  });

  it("does not fall back to stale defaults if settings cannot load", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "Settings unavailable" }), { status: 503 })));
    await expect(fetchWalletRpcSettings("mainnet")).rejects.toThrow("Settings unavailable");
  });
});