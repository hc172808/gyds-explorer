import { afterEach, describe, expect, it, vi } from "vitest";
import { checkRpcEndpoint, getExpectedChainId, getNetworkStats, getRpcEndpoints } from "../rpc";
import { saveRuntimeNodeSettings } from "../networkApi";
import {
  DEFAULT_PRIMARY_RPC,
  fixedRpcEndpoint,
  getSelectedNetworkConfig,
  NETWORK_CHAIN_IDS,
  publicWalletRpcEndpoint,
  setSelectedNetworkConfig,
} from "../networkConfig";

const originalNetwork = getSelectedNetworkConfig();

afterEach(() => {
  vi.unstubAllGlobals();
  setSelectedNetworkConfig(originalNetwork);
});

describe("active network RPC configuration", () => {
  it("does not assume an upstream RPC endpoint is reachable", () => {
    expect(DEFAULT_PRIMARY_RPC).toBe("");
  });

  it("gives wallets the stable public proxy instead of a preview origin", () => {
    expect(publicWalletRpcEndpoint("mainnet"))
      .toBe("https://app.netlifegy.com/api/rpc?network=mainnet");
    expect(publicWalletRpcEndpoint("testnet"))
      .toBe("https://app.netlifegy.com/api/rpc?network=testnet");
  });

  it("saves changed RPC URLs through the authenticated server settings endpoint", async () => {
    vi.stubGlobal("localStorage", { getItem: () => "test-admin-token" });
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ success: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const settings = {
      primaryRpc: "https://mainnet-rpc.example",
      boostnodeRpc: "https://fallback-rpc.example",
      bootnodeEnode: "",
    };
    expect(await saveRuntimeNodeSettings(settings)).toEqual({ success: true });
    expect(fetchMock).toHaveBeenCalledWith("/api/nodes/runtime-settings", {
      method: "PUT",
      headers: { Authorization: "Bearer test-admin-token", "Content-Type": "application/json" },
      body: JSON.stringify(settings),
    });
  });

  it("does not report a save as successful when the API rejects it", async () => {
    vi.stubGlobal("localStorage", { getItem: () => null });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "Admin authorization required" }), { status: 403 })));
    await expect(saveRuntimeNodeSettings({ primaryRpc: "https://mainnet-rpc.example", boostnodeRpc: "https://fallback-rpc.example", bootnodeEnode: "" }))
      .rejects.toThrow("Admin authorization required");
  });

  it("uses the mainnet proxy and chain ID when mainnet is selected", () => {
    setSelectedNetworkConfig({
      type: "mainnet",
      name: "Mainnet",
      rpcEndpoints: [fixedRpcEndpoint("mainnet")],
      chainId: NETWORK_CHAIN_IDS.mainnet,
    });

    expect(getRpcEndpoints()).toEqual(["/api/rpc?network=mainnet"]);
    expect(getExpectedChainId()).toBe(198282);
  });

  it("uses the testnet proxy and chain ID when testnet is selected", () => {
    setSelectedNetworkConfig({
      type: "testnet",
      name: "Testnet",
      rpcEndpoints: [fixedRpcEndpoint("testnet")],
      chainId: NETWORK_CHAIN_IDS.testnet,
    });

    expect(getRpcEndpoints()).toEqual(["/api/rpc?network=testnet"]);
    expect(getExpectedChainId()).toBe(198281);
  });

  it("accepts the reported chain ID for a custom RPC and routes reads to that endpoint", async () => {
    const endpoint = "https://rpc.example.invalid";
    setSelectedNetworkConfig({
      type: "custom",
      name: "Custom RPC",
      rpcEndpoints: [endpoint],
      chainId: null,
      customRpcUrl: endpoint,
    });
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body)) as { method: string };
      const results: Record<string, string> = {
        eth_chainId: "0x30a69",
        eth_blockNumber: "0x2a",
        eth_gasPrice: "0x3b9aca00",
      };
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: results[request.method] ?? "0x0" }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    expect(getRpcEndpoints()).toEqual([endpoint]);
    expect(getExpectedChainId()).toBeNull();
    await expect(getNetworkStats()).resolves.toMatchObject({ chainId: 199273, blockNumber: 42 });
    await expect(checkRpcEndpoint(endpoint)).resolves.toMatchObject({ online: true, chainId: 199273 });
    expect(fetchMock).toHaveBeenCalledWith(endpoint, expect.objectContaining({ method: "POST" }));
  });
});
