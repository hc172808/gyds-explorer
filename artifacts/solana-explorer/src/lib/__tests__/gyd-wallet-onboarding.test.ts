import { afterEach, describe, expect, it, vi } from "vitest";
import { Interface, ZeroAddress } from "ethers";
import { addGydToken, resolveGydAsset, verifyGydAsset } from "../wallet";
import type { CoinSetting } from "../networkApi";

const address = "0x1111111111111111111111111111111111111111";
const saved: CoinSetting = { symbol: "GYD", name: "GYD", decimals: 6, contractAddress: address, logoUrl: "/assets/gyd-logo.png", description: "Protocol token" };
const asset = { address, symbol: "GYD", decimals: 6 };
const abi = new Interface(["function name() returns(string)", "function symbol() returns(string)", "function decimals() returns(uint8)", "function totalSupply() returns(uint256)"]);
function reader(options: { chain?: string; name?: string; symbol?: string; decimals?: number; code?: string } = {}) {
  return vi.fn(async (method: string, params: unknown[] = []) => {
    if (method === "eth_chainId") return options.chain ?? "0x3068a";
    if (method === "eth_getCode") return options.code ?? "0x6000";
    const parsed = abi.parseTransaction({ data: (params[0] as { data: string }).data });
    if (!parsed) throw new Error("Unsupported method");
    const values = { name: options.name ?? "GYD", symbol: options.symbol ?? "GYD", decimals: options.decimals ?? 6, totalSupply: 12345678901234567890n };
    return abi.encodeFunctionResult(parsed.name, [values[parsed.name as keyof typeof values]]);
  });
}
afterEach(() => vi.unstubAllGlobals());
describe("GYD release wallet rules", () => {
  it("uses the saved address instead of stale build-time metadata", () => {
    expect(resolveGydAsset("mainnet", [saved], { address: "0x2222222222222222222222222222222222222222", symbol: "GYD", decimals: 6, image: "" })).toMatchObject({ address, decimals: 6 });
  });
  it("never resolves Mainnet GYD on Testnet or a custom network", () => {
    expect(resolveGydAsset("testnet", [saved])).toBeNull();
    expect(resolveGydAsset("custom", [saved])).toBeNull();
  });
  it("rejects zero or invalid registered addresses", () => {
    for (const contractAddress of [ZeroAddress, "bad"]) expect(resolveGydAsset("mainnet", [{ ...saved, contractAddress }])).toBeNull();
  });
  it("reads exact integer supply and verified six-decimal GYD metadata", async () => {
    expect(await verifyGydAsset(asset, reader())).toMatchObject({ name: "GYD", symbol: "GYD", decimals: 6, totalSupply: 12345678901234567890n });
  });
  for (const options of [{ name: "Fake" }, { symbol: "OTHER" }, { decimals: 18 }]) {
    it(`rejects mismatched ${Object.keys(options)[0]}`, async () => {
      await expect(verifyGydAsset(asset, reader(options))).rejects.toThrow("approved GYD");
    });
  }
  it("rejects undeployed contracts and wrong-chain RPCs", async () => {
    await expect(verifyGydAsset(asset, reader({ code: "0x" }))).rejects.toThrow("No deployed contract");
    await expect(verifyGydAsset(asset, reader({ chain: "0x30689" }))).rejects.toThrow("Wrong network");
  });
  it("does not call watchAsset when the wallet is on Testnet", async () => {
    const provider = { request: vi.fn(async () => "0x30689") };
    const read = reader();
    await expect(addGydToken(provider, asset, read)).rejects.toThrow("Mainnet (198282)");
    expect(provider.request).toHaveBeenCalledTimes(1); expect(read).not.toHaveBeenCalled();
  });
  it("imports only after wallet and contract verification", async () => {
    const provider = { request: vi.fn(async ({ method }: { method: string }) => method === "eth_chainId" ? "0x3068a" : true) };
    await addGydToken(provider, asset, reader());
    expect(provider.request).toHaveBeenLastCalledWith({ method: "wallet_watchAsset", params: [{ type: "ERC20", options: { address, symbol: "GYD", decimals: 6 } }] });
  });
  it("preserves rejection and unsupported-method failures", async () => {
    for (const code of [4001, 4200]) {
      const provider = { request: vi.fn(async ({ method }: { method: string }) => {
        if (method === "eth_chainId") return "0x3068a";
        throw Object.assign(new Error("Wallet refused"), { code });
      }) };
      await expect(addGydToken(provider, asset, reader())).rejects.toMatchObject({ code });
    }
  });
});