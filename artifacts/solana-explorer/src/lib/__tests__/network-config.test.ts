import { describe, expect, it } from "vitest";
import { isValidHttpRpcUrl, localTokenStorageKey, NETWORK_CHAIN_IDS, type SelectedNetworkConfig } from "../networkConfig";

describe("custom RPC URL validation", () => {
  it("allows only absolute HTTP and HTTPS endpoints", () => {
    expect(isValidHttpRpcUrl("https://rpc.example")).toBe(true);
    expect(isValidHttpRpcUrl("http://localhost:8545")).toBe(true);
    expect(isValidHttpRpcUrl("  https://rpc.example  ")).toBe(true);
    expect(isValidHttpRpcUrl("ws://rpc.example")).toBe(false);
    expect(isValidHttpRpcUrl("javascript:alert(1)")).toBe(false);
    expect(isValidHttpRpcUrl("not a URL")).toBe(false);
    expect(isValidHttpRpcUrl("")).toBe(false);
  });
});

describe("network-specific token storage", () => {
  it("keeps mainnet and testnet token registries separate", () => {
    const mainnet: SelectedNetworkConfig = {
      type: "mainnet",
      name: "Mainnet",
      rpcEndpoints: [],
      chainId: NETWORK_CHAIN_IDS.mainnet,
    };
    const testnet: SelectedNetworkConfig = {
      type: "testnet",
      name: "Testnet",
      rpcEndpoints: [],
      chainId: NETWORK_CHAIN_IDS.testnet,
    };

    expect(localTokenStorageKey(mainnet)).not.toBe(localTokenStorageKey(testnet));
  });

  it("keeps custom RPC token registries separate by RPC URL", () => {
    const customConfig = (customRpcUrl: string): SelectedNetworkConfig => ({
      type: "custom",
      name: "Custom RPC",
      rpcEndpoints: [customRpcUrl],
      chainId: null,
      customRpcUrl,
    });

    expect(localTokenStorageKey(customConfig("https://rpc-one.example")))
      .not.toBe(localTokenStorageKey(customConfig("https://rpc-two.example")));
  });
});
