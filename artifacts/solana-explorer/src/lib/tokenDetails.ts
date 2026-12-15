import { Interface, isAddress, ZeroAddress, parseUnits } from "ethers";
import { rpcCall } from "./rpc";

const abi = new Interface([
  "function name() view returns (string)", "function symbol() view returns (string)",
  "function decimals() view returns (uint8)", "function totalSupply() view returns (uint256)",
  "function balanceOf(address) view returns (uint256)", "function owner() view returns (address)",
  "function paused() view returns (bool)", "event Transfer(address indexed from, address indexed to, uint256 value)",
]);
export type RpcReader = (method: string, params?: unknown[]) => Promise<unknown>;
export interface TokenDetails { address: string; name: string; symbol: string; decimals: number; totalSupply: bigint; owner: string | null; paused: boolean | null }
export interface TokenTransfer { hash: string; from: string; to: string; amount: bigint; block: number; index: number; type: "transfer" | "mint" | "burn" }
export async function validateTokenChain(chainId: number | null, read: RpcReader = rpcCall) {
  const actual = BigInt(String(await read("eth_chainId", [])));
  if (chainId !== null && actual !== BigInt(chainId)) throw new Error(`Wrong network: expected chain ${chainId}, received ${actual}.`);
}
async function contractRead(address: string, method: string, args: unknown[], read: RpcReader) {
  const value = await read("eth_call", [{ to: address, data: abi.encodeFunctionData(method, args) }, "latest"]);
  return abi.decodeFunctionResult(method, String(value))[0];
}
export async function fetchTokenDetails(address: string, chainId: number | null, read: RpcReader = rpcCall): Promise<TokenDetails> {
  if (!isAddress(address) || address.toLowerCase() === ZeroAddress) throw new Error("Enter a valid token contract address.");
  await validateTokenChain(chainId, read);
  const code = String(await read("eth_getCode", [address, "latest"]));
  if (!/^0x[0-9a-f]+$/i.test(code) || /^0x0*$/i.test(code)) throw new Error("No deployed contract was found at this address on the selected network.");
  const [name, symbol, decimals, totalSupply, owner, paused] = await Promise.all([
    contractRead(address, "name", [], read), contractRead(address, "symbol", [], read),
    contractRead(address, "decimals", [], read), contractRead(address, "totalSupply", [], read),
    contractRead(address, "owner", [], read).catch(() => null), contractRead(address, "paused", [], read).catch(() => null),
  ]);
  return { address, name: String(name), symbol: String(symbol), decimals: Number(decimals), totalSupply: BigInt(totalSupply), owner: owner === null ? null : String(owner), paused: paused === null ? null : Boolean(paused) };
}
export async function fetchTokenHolding(address: string, wallet: string, chainId: number | null, read: RpcReader = rpcCall): Promise<bigint> {
  await validateTokenChain(chainId, read);
  return BigInt(await contractRead(address, "balanceOf", [wallet], read));
}
export function decodeTokenTransfer(log: { topics: string[]; data: string; transactionHash: string; blockNumber: string; logIndex: string }): TokenTransfer {
  const parsed = abi.parseLog(log);
  if (!parsed) throw new Error("Unrecognized transfer event.");
  const from = String(parsed.args[0]), to = String(parsed.args[1]);
  return { hash: log.transactionHash, from, to, amount: BigInt(parsed.args[2]), block: Number(BigInt(log.blockNumber)), index: Number(BigInt(log.logIndex)), type: from.toLowerCase() === ZeroAddress ? "mint" : to.toLowerCase() === ZeroAddress ? "burn" : "transfer" };
}
export async function fetchRecentTokenTransfers(address: string, chainId: number | null, read: RpcReader = rpcCall) {
  await validateTokenChain(chainId, read);
  const head = Number(BigInt(String(await read("eth_blockNumber", []))));
  const fromBlock = Math.max(0, head - 1999);
  const logs = await read("eth_getLogs", [{ address, fromBlock: `0x${fromBlock.toString(16)}`, toBlock: `0x${head.toString(16)}`, topics: [abi.getEvent("Transfer")!.topicHash] }]);
  if (!Array.isArray(logs)) throw new Error("The RPC did not return token transfer logs.");
  const transfers = logs.filter((log) => !log.removed).map(decodeTokenTransfer).sort((a, b) => b.block - a.block || b.index - a.index);
  return { fromBlock, toBlock: head, transfers };
}
export function validateTokenSend(recipient: string, amount: string, decimals: number, balance: bigint): bigint {
  if (!isAddress(recipient) || recipient.toLowerCase() === ZeroAddress) throw new Error("Enter a valid, nonzero recipient wallet address.");
  if (!/^\d+(\.\d+)?$/.test(amount)) throw new Error("Enter a positive token amount.");
  const raw = parseUnits(amount, decimals);
  if (raw <= 0n) throw new Error("Enter a positive token amount.");
  if (raw > balance) throw new Error("Amount exceeds your token balance.");
  return raw;
}
