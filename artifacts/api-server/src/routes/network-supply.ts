import { readFile } from "node:fs/promises";
import { Router, type IRouter } from "express";

const router: IRouter = Router();

const NETWORKS = {
  mainnet: {
    chainId: 198282,
    path: process.env.GYDS_MAINNET_GENESIS_PATH || "/etc/gyds/genesis.json",
  },
  testnet: {
    chainId: 198281,
    path: process.env.GYDS_TESTNET_GENESIS_PATH || "/etc/gyds-testnet/genesis.json",
  },
} as const;

type GenesisAllocation = { balance?: unknown };
type GenesisFile = {
  config?: { chainId?: unknown };
  alloc?: Record<string, GenesisAllocation>;
};

export function sumGenesisAllocations(genesis: GenesisFile, expectedChainId: number): bigint {
  const chainId = genesis.config?.chainId;
  if (chainId === undefined || !/^\d+$/.test(String(chainId)) || BigInt(String(chainId)) !== BigInt(expectedChainId)) {
    throw new Error("Genesis chain ID does not match the selected network");
  }

  const allocations = genesis.alloc;
  if (!allocations || typeof allocations !== "object" || Array.isArray(allocations)) {
    throw new Error("Genesis allocations are unavailable");
  }

  return Object.values(allocations).reduce((total, allocation) => {
    const balance = allocation?.balance;
    if (typeof balance !== "string" || !/^(?:0x[0-9a-f]+|\d+)$/i.test(balance)) {
      throw new Error("Genesis allocation has an invalid balance");
    }
    return total + BigInt(balance);
  }, 0n);
}

router.get("/network-supply", async (req, res) => {
  const network = req.query.network;
  if (network !== "mainnet" && network !== "testnet") {
    res.status(400).json({ error: "Network must be mainnet or testnet" });
    return;
  }

  const source = NETWORKS[network];
  try {
    const content = await readFile(source.path, "utf8");
    const genesis = JSON.parse(content) as GenesisFile;
    const rawSupply = sumGenesisAllocations(genesis, source.chainId);
    res.setHeader("Cache-Control", "no-store");
    res.json({ network, chainId: source.chainId, decimals: 18, rawSupply: rawSupply.toString() });
  } catch {
    res.status(503).json({ error: "The configured node genesis supply is unavailable" });
  }
});

export default router;
