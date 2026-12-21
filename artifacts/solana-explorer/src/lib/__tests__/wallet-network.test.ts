import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createWalletNetworkConfig,
  addTokenToWallet,
  addGydsNetwork,
  getRpcChainId,
  getRpcUrls,
  switchToGydsNetwork,
  type EthereumProvider,
} from "../wallet";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("private Testnet wallet setup", () => {
  it("passes an absolute PNG icon when importing a token", async () => {
    vi.stubGlobal("window", { location: { origin: "https://explorer.netlifegy.com" } });
    const provider: EthereumProvider = { request: vi.fn(async () => true) };
    await addTokenToWallet({
      address: "0x1111111111111111111111111111111111111111",
      symbol: "GYD",
      decimals: 6,
      image: "/assets/gyd-logo.png",
    }, provider);

    expect(provider.request).toHaveBeenCalledWith({
      method: "wallet_watchAsset",
      params: [{
        type: "ERC20",
        options: {
          address: "0x1111111111111111111111111111111111111111",
          symbol: "GYD",
          decimals: 6,
          image: "https://explorer.netlifegy.com/assets/gyd-logo.png",
        },
      }],
    });
  });

  it("switches an existing mainnet instead of trying to add it again", async () => {
    const provider: EthereumProvider = { request: vi.fn(async ({ method }) => method === "eth_chainId" ? "0x1" : null) };
    const fetcher = vi.fn();
    await addGydsNetwork(["https://app.netlifegy.com/api/rpc"], createWalletNetworkConfig("mainnet", 198282n), provider, fetcher);
    expect(provider.request).toHaveBeenCalledWith({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x3068a" }] });
    expect(vi.mocked(provider.request).mock.calls.some(([r]) => r.method === "wallet_addEthereumChain")).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("does not add a duplicate network when switching fails with a node error", async () => {
    const provider: EthereumProvider = { request: vi.fn(async ({ method }) => {
      if (method === "eth_chainId") return "0x1";
      throw Object.assign(new Error("Node error"), { code: -32603 });
    }) };
    await expect(switchToGydsNetwork(provider, ["https://app.netlifegy.com/api/rpc"])) .rejects.toThrow("Node error");
    expect(vi.mocked(provider.request).mock.calls.some(([r]) => r.method === "wallet_addEthereumChain")).toBe(false);
  });

  it("uses a healthy fallback when the primary node is offline", async () => {
    const fetcher = vi.fn().mockRejectedValueOnce(new Error("Offline")).mockResolvedValueOnce(new Response(JSON.stringify({ result: "0x3068a" })));
    expect(await getRpcChainId(["https://offline.example", "https://app.netlifegy.com/api/rpc"], 198282n, fetcher)).toBe(198282n);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("imports only healthy endpoints for the expected mainnet", async () => {
    const provider: EthereumProvider = { request: vi.fn(async ({ method }) => {
      if (method === "eth_chainId") return "0x1";
      if (method === "wallet_switchEthereumChain") throw Object.assign(new Error("Unknown chain"), { code: 4902 });
      return null;
    }) };
    const fetcher = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url) === "https://offline.example") throw new Error("Offline");
      const method = JSON.parse(String(init?.body)).method;
      return new Response(JSON.stringify({ result: method === "eth_chainId" ? "0x3068a" : "0x123" }));
    });
    await addGydsNetwork(["https://offline.example", "https://app.netlifegy.com/api/rpc"], createWalletNetworkConfig("mainnet", 198282n), provider, fetcher as typeof fetch);
    const add = vi.mocked(provider.request).mock.calls.find(([r]) => r.method === "wallet_addEthereumChain");
    expect(add?.[0].params?.[0]).toMatchObject({
      rpcUrls: ["https://app.netlifegy.com/api/rpc"],
      nativeCurrency: { decimals: 18 },
      blockExplorerUrls: ["https://explorer.netlifegy.com/"],
      iconUrls: ["https://explorer.netlifegy.com/assets/gyds-logo.png"],
    });
  });

  it("does not ask a wallet to import an RPC that only answers chain ID", async () => {
    const provider: EthereumProvider = { request: vi.fn(async ({ method }) => {
      if (method === "eth_chainId") return "0x1";
      if (method === "wallet_switchEthereumChain") throw Object.assign(new Error("Unknown chain"), { code: 4902 });
      return null;
    }) };
    const fetcher = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const method = JSON.parse(String(init?.body)).method;
      if (method === "eth_blockNumber") return new Response("error code: 502", { status: 502 });
      return new Response(JSON.stringify({ result: "0x3068a" }));
    });

    await expect(addGydsNetwork(
      ["https://app.netlifegy.com/api/rpc"],
      createWalletNetworkConfig("mainnet", 198282n),
      provider,
      fetcher as typeof fetch,
    )).rejects.toThrow("HTTP 502");
    expect(vi.mocked(provider.request).mock.calls.some(([r]) => r.method === "wallet_addEthereumChain")).toBe(false);
  });

  it("builds the private Testnet network with TGYDS as its native coin", () => {
    const network = createWalletNetworkConfig("testnet", 198281n);

    expect(network).toMatchObject({
      chainId: "0x30689",
      chainName: "GYDS Private Testnet",
      nativeCurrency: { name: "TGYDS", symbol: "TGYDS", decimals: 18 },
    });
  });

  it("turns same-origin RPC paths into absolute wallet URLs", () => {
    expect(getRpcUrls("/api/rpc?network=testnet"))
      .toEqual(["http://localhost/api/rpc?network=testnet"]);
  });

  it("validates and adds the Testnet with absolute RPC details before switching", async () => {
    const rpcUrl = "https://explorer.example/api/rpc?network=testnet";
    let added = false;
    const provider: EthereumProvider = {
      request: vi.fn(async ({ method }) => {
        if (method === "eth_chainId") return "0x1";
        if (method === "wallet_switchEthereumChain") {
          if (!added) throw Object.assign(new Error("Unknown chain"), { code: 4902 });
          return null;
        }
        if (method === "wallet_addEthereumChain") {
          added = true;
          return null;
        }
        throw new Error(`Unexpected wallet method: ${method}`);
      }),
    };
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const method = JSON.parse(String(init?.body)).method;
      return new Response(JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        result: method === "eth_chainId" ? "0x30689" : "0x123",
      }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    await switchToGydsNetwork(provider, [rpcUrl], "testnet");

    const addCall = vi.mocked(provider.request).mock.calls.find(([request]) => request.method === "wallet_addEthereumChain");
    expect(addCall?.[0].params?.[0]).toMatchObject({
      chainId: "0x30689",
      chainName: "GYDS Private Testnet",
      rpcUrls: [rpcUrl],
      nativeCurrency: { name: "TGYDS", symbol: "TGYDS", decimals: 18 },
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
