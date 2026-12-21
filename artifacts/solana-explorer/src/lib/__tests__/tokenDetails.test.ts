import { describe, expect, it, vi } from "vitest";
import { Interface, ZeroAddress } from "ethers";
import { fetchTokenDetails, fetchRecentTokenTransfers, fetchTokenHolding, decodeTokenTransfer, validateTokenSend } from "../tokenDetails";
import { formatUnitsRaw } from "../coins";
const address = "0x1111111111111111111111111111111111111111";
const wallet = "0x2222222222222222222222222222222222222222";
const abi = new Interface(["function name() returns (string)", "function symbol() returns (string)", "function decimals() returns (uint8)", "function totalSupply() returns (uint256)", "function balanceOf(address) returns (uint256)", "event Transfer(address indexed from,address indexed to,uint256 value)"]);
function reader(decimals = 6) { return vi.fn(async (method: string, params: unknown[] = []) => {
  if (method === "eth_chainId") return "0x3068a";
  if (method === "eth_getCode") return "0x60006000";
  const call = params[0] as { data: string };
  const parsed = abi.parseTransaction({ data: call.data });
  if (!parsed) throw new Error("Unsupported method");
  const values: Record<string, unknown> = { name: "GYD", symbol: "GYD", decimals, totalSupply: 12345678901234567890n, balanceOf: 1234567n };
  return abi.encodeFunctionResult(parsed.name, [values[parsed.name]]);
}); }
describe("token detail correctness", () => {
  it("reads actual GYD 6-decimal metadata and leaves unsupported permissions unknown", async () => {
    const token = await fetchTokenDetails(address, 198282, reader());
    expect(token.decimals).toBe(6); expect(token.totalSupply).toBe(12345678901234567890n);
    expect(formatUnitsRaw(token.totalSupply, token.decimals)).toBe("12345678901234.56789");
    expect(token.owner).toBeNull(); expect(token.paused).toBeNull();
  });
  it("preserves 18-decimal values without rescaling stored amounts", async () => {
    const token = await fetchTokenDetails(address, 198282, reader(18));
    expect(token.decimals).toBe(18); expect(token.totalSupply).toBe(12345678901234567890n);
  });
  it("rejects chain 198281 when Mainnet 198282 is requested", async () => {
    const read = vi.fn().mockResolvedValue("0x30689");
    await expect(fetchTokenDetails(address, 198282, read)).rejects.toThrow("Wrong network"); expect(read).toHaveBeenCalledTimes(1);
  });
  it("rejects undeployed contract addresses", async () => {
    const read = vi.fn().mockResolvedValueOnce("0x3068a").mockResolvedValueOnce("0x");
    await expect(fetchTokenDetails(address, 198282, read)).rejects.toThrow("No deployed contract");
  });
  it("rejects invalid and zero addresses before RPC reads", async () => {
    const read = vi.fn(); for (const value of ["bad", ZeroAddress]) await expect(fetchTokenDetails(value, 198282, read)).rejects.toThrow("valid token contract"); expect(read).not.toHaveBeenCalled();
  });
  it("reads connected wallet balances in base units", async () => { expect(await fetchTokenHolding(address, wallet, 198282, reader())).toBe(1234567n); });
  for (const [from, to, type] of [[ZeroAddress, wallet, "mint"], [wallet, ZeroAddress, "burn"], [address, wallet, "transfer"]]) {
    it(`classifies ${type} events from actual indexed addresses`, () => {
      const log = abi.encodeEventLog(abi.getEvent("Transfer")!, [from, to, 1000000n]);
      expect(decodeTokenTransfer({ ...log, transactionHash: "0xabc", blockNumber: "0x10", logIndex: "0x2" })).toMatchObject({ type, amount: 1000000n, block: 16 });
    });
  }
  it("bounds recent history to 2000 blocks and excludes removed logs", async () => {
    const read = vi.fn().mockResolvedValueOnce("0x3068a").mockResolvedValueOnce("0x1000").mockResolvedValueOnce([{ removed: true }]);
    expect(await fetchRecentTokenTransfers(address, 198282, read)).toEqual({ indexed: false, indexedThrough: 4096, total: 0, fromBlock: 2097, toBlock: 4096, transfers: [] });
    expect(read.mock.calls[2][1][0]).toMatchObject({ address, fromBlock: "0x831", toBlock: "0x1000" });
  });
});
describe("wallet send rules", () => {
  it("converts GYD amounts with 6 decimals exactly", () => { expect(validateTokenSend(wallet, "1.234567", 6, 2000000n)).toBe(1234567n); });
  it("converts 18-decimal amounts exactly", () => { expect(validateTokenSend(wallet, "1.000000000000000001", 18, 2000000000000000000n)).toBe(1000000000000000001n); });
  it("rejects zero, negative and invalid amounts", () => { for (const amount of ["0", "-1", "abc"]) expect(() => validateTokenSend(wallet, amount, 6, 10n)).toThrow("positive"); });
  it("rejects amounts exceeding the actual balance", () => { expect(() => validateTokenSend(wallet, "2", 6, 1000000n)).toThrow("exceeds"); });
  it("rejects excess fractional precision", () => { expect(() => validateTokenSend(wallet, "1.0000001", 6, 10000000n)).toThrow(); });
  it("rejects invalid and zero recipients", () => { for (const value of ["bad", ZeroAddress]) expect(() => validateTokenSend(value, "1", 6, 1000000n)).toThrow("recipient"); });
});
