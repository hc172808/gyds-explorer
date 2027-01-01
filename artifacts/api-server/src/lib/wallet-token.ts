import { Contract, FetchRequest, getAddress, JsonRpcProvider, ZeroAddress } from "ethers";

export interface VerifiedGydMetadata { address: string; name: string; symbol: string; decimals: number; totalSupply: string }

/** Metadata verification is not evidence of reserves, redemption or audit approval. */
export async function verifyPublishedGyd(address: string, rpcUrls: string[]): Promise<VerifiedGydMetadata> {
  const checked = getAddress(address);
  if (checked === ZeroAddress) throw new Error("GYD requires a nonzero deployed contract address.");
  let lastError: unknown;
  for (const rpcUrl of rpcUrls) {
    const request = new FetchRequest(rpcUrl);
    request.timeout = 5000;
    const provider = new JsonRpcProvider(request, undefined, { batchMaxCount: 1 });
    try {
      if ((await provider.getNetwork()).chainId !== 198282n) throw new Error("GYD RPC must report Mainnet chain 198282.");
      if (/^0x0*$/i.test(await provider.getCode(checked))) throw new Error("No deployed GYD contract found.");
      const contract = new Contract(checked, ["function name() view returns(string)", "function symbol() view returns(string)", "function decimals() view returns(uint8)", "function totalSupply() view returns(uint256)"], provider);
      const [name, symbol, decimals, totalSupply] = await Promise.all([contract.name(), contract.symbol(), contract.decimals(), contract.totalSupply()]);
      if (name !== "GYD" || symbol !== "GYD" || Number(decimals) !== 6) throw new Error("GYD contract must report name GYD, symbol GYD and 6 decimals.");
      return { address: checked, name, symbol, decimals: 6, totalSupply: BigInt(totalSupply).toString() };
    } catch (error) { lastError = error; }
    finally { provider.destroy(); }
  }
  throw lastError instanceof Error ? lastError : new Error("No public Mainnet RPC is available to verify GYD.");
}