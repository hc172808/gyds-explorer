export type AmountsOutReader = (amountIn: bigint, path: string[]) => Promise<readonly unknown[]>;

export interface SwapRouteQuote {
  path: string[];
  amountOut: bigint;
}

export async function findBestSwapRoute(
  readAmountsOut: AmountsOutReader,
  amountIn: bigint,
  inputAddress: string,
  outputAddress: string,
  intermediateAddresses: string[],
): Promise<SwapRouteQuote> {
  const inputKey = inputAddress.toLowerCase();
  const outputKey = outputAddress.toLowerCase();
  const seen = new Set([inputKey, outputKey]);
  const intermediates = intermediateAddresses.filter((address) => {
    const key = address.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const paths = [
    [inputAddress, outputAddress],
    ...intermediates.map((address) => [inputAddress, address, outputAddress]),
  ];
  const quotes = await Promise.all(paths.map(async (path) => {
    try {
      const amounts = await readAmountsOut(amountIn, path);
      if (!Array.isArray(amounts) || amounts.length !== path.length) return null;
      const amountOut = BigInt(amounts[amounts.length - 1] as string | number | bigint);
      return amountOut > 0n ? { path, amountOut } : null;
    } catch {
      return null;
    }
  }));

  const bestQuote = quotes.reduce<SwapRouteQuote | null>((best, quote) => (
    quote && (!best || quote.amountOut > best.amountOut) ? quote : best
  ), null);
  if (!bestQuote) throw new Error("No direct or two-pool route with liquidity was found for this pair.");
  return bestQuote;
}
