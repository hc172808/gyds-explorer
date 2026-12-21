import { describe, expect, it, vi } from "vitest";
import { findBestSwapRoute } from "../mainnetSwapRouting";

const nativeWrapped = "0x0000000000000000000000000000000000000010";
const gyd = "0x0000000000000000000000000000000000000020";
const other = "0x0000000000000000000000000000000000000030";

describe("Mainnet swap route selection", () => {
  it("chooses the route with the highest quoted output", async () => {
    const readAmountsOut = vi.fn(async (_amount: bigint, path: string[]) => (
      path.length === 2 ? [1n, 100n] : [1n, 2n, 125n]
    ));

    const result = await findBestSwapRoute(readAmountsOut, 1n, nativeWrapped, gyd, [other]);

    expect(result).toEqual({ path: [nativeWrapped, other, gyd], amountOut: 125n });
  });

  it("uses a configured intermediate when the direct pair has no liquidity", async () => {
    const readAmountsOut = vi.fn(async (_amount: bigint, path: string[]) => {
      if (path.length === 2) throw new Error("pair missing");
      return [1n, 2n, 3n];
    });

    const result = await findBestSwapRoute(readAmountsOut, 1n, nativeWrapped, gyd, [other]);

    expect(result.path).toEqual([nativeWrapped, other, gyd]);
    expect(result.amountOut).toBe(3n);
  });

  it("ignores duplicate or endpoint intermediates", async () => {
    const readAmountsOut = vi.fn(async (_amount: bigint, path: string[]) => {
      if (path.length === 2) return [1n, 5n];
      return [1n, 2n, 10n];
    });

    await findBestSwapRoute(readAmountsOut, 1n, nativeWrapped, gyd, [nativeWrapped, other, other, gyd]);

    expect(readAmountsOut).toHaveBeenCalledTimes(2);
  });

  it("does not fabricate a route when every pool query fails", async () => {
    const readAmountsOut = vi.fn(async () => { throw new Error("no pool"); });

    await expect(findBestSwapRoute(readAmountsOut, 1n, nativeWrapped, gyd, [other]))
      .rejects.toThrow("No direct or two-pool route with liquidity was found for this pair.");
  });
});
