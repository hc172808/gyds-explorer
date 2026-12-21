import { useState } from "react";
import { BrowserProvider, ContractFactory, JsonRpcProvider, Contract, formatUnits } from "ethers";
import TOKEN_ARTIFACT from "./gyds-token-artifact.json";
import TGYD_TOKEN_ARTIFACT from "./tgyd-token-artifact.json";
import { getEthereumProvider, getEthereumProviderForAccount } from "./ethereumProvider";
import { getNativeCoinForNetwork } from "./coins";
import { GYDS_CHAIN_ID, NETWORK_CHAIN_IDS, type NetworkType } from "./networkConfig";
import { fetchWalletRpcSettings } from "./networkApi";
import { addGydsNetwork, createWalletNetworkConfig } from "./wallet";

export { GYDS_CHAIN_ID, GYDS_CHAIN_HEX } from "./networkConfig";

export type DeployStatus = "idle" | "connecting" | "switching" | "deploying" | "confirming" | "success" | "error";

export interface DeployResult {
  contractAddress: string;
  txHash: string;
  name: string;
  symbol: string;
  decimals: number;
  supply: string;
  mintable: boolean;
  maxSupply?: string;
  deployer: string;
  deploymentBlock: number | null;
  deployedAt: string;
}

export interface DeployParams {
  name: string;
  symbol: string;
  decimals: number;
  initialSupply: string;
  mintable: boolean;
  maxSupply: string;
  expectedDeployer?: string;
}

export async function estimateTokenDeploymentFee(params: DeployParams, rpcUrl: string): Promise<{ gasLimit: string; estimatedNativeFee: string }> {
  if (!params.expectedDeployer) throw new Error("An authenticated deployer wallet is required for gas estimation.");
  const isTgyd = params.symbol.trim().toUpperCase() === "TGYD";
  const artifact = isTgyd ? TGYD_TOKEN_ARTIFACT : TOKEN_ARTIFACT;
  const factory = new ContractFactory(artifact.abi, artifact.bytecode);
  const deployment = isTgyd
    ? await factory.getDeployTransaction(params.name, params.symbol, params.decimals, BigInt(params.initialSupply), BigInt(params.maxSupply), params.mintable)
    : await factory.getDeployTransaction(params.name, params.symbol, params.decimals, BigInt(params.initialSupply), BigInt(params.maxSupply), params.mintable);
  const provider = new JsonRpcProvider(rpcUrl, undefined, { batchMaxCount: 1 });
  const [gasLimit, feeData] = await Promise.all([
    provider.estimateGas({ ...deployment, from: params.expectedDeployer }),
    provider.getFeeData(),
  ]);
  const feePerGas = feeData.maxFeePerGas ?? feeData.gasPrice;
  if (feePerGas === null) throw new Error("The selected RPC did not return a gas price.");
  return {
    gasLimit: gasLimit.toString(),
    estimatedNativeFee: formatUnits(gasLimit * feePerGas, 18),
  };
}

export function getTokenDeploymentNetworkError(
  symbol: string,
  networkType: NetworkType,
  selectedChainId: number | null,
): string | null {
  const normalizedSymbol = symbol.trim().toUpperCase();
  if (networkType === "custom" || (selectedChainId !== NETWORK_CHAIN_IDS.mainnet && selectedChainId !== NETWORK_CHAIN_IDS.testnet)) {
    return "Token contracts can only be deployed to the configured GYDSChain Mainnet or Testnet.";
  }
  if (normalizedSymbol === "GYD" && (
    networkType !== "mainnet" ||
    selectedChainId !== NETWORK_CHAIN_IDS.mainnet
  )) {
    return "GYD can only be deployed on GYDS Mainnet.";
  }
  if (normalizedSymbol === "TGYD" && (
    networkType !== "testnet" ||
    selectedChainId !== NETWORK_CHAIN_IDS.testnet
  )) {
    return "TGYD can only be deployed on GYDS Testnet.";
  }
  return null;
}

export function formatDeployError(
  error: unknown,
  networkName: string,
  chainId: bigint | number | null,
  nativeCoinSymbol = "GYDS",
): string {
  const value = error as any;
  const message = [
    typeof error === "string" ? error : "",
    value?.reason,
    value?.shortMessage,
    value?.message,
    value?.info?.error?.message,
    value?.error?.message,
    value?.data?.message,
  ].filter((part) => typeof part === "string" && part.length > 0).join(" ");

  if (/no asset fund|no native gyds|insufficient funds|funds for gas|not enough funds|insufficient balance|balance too low/i.test(message)) {
    const chainText = chainId === null ? "" : ` (chain ID ${chainId})`;
    return `This wallet does not have enough native ${nativeCoinSymbol} to pay deployment fees on ${networkName}${chainText}. Fund the same admin wallet with ${nativeCoinSymbol} on this network, then retry. ERC-20 token balances cannot pay gas.`;
  }

  return message.replace(/\(action=.*/, "").trim() || "Deployment failed";
}

export function useTokenDeploy(
  rpcUrl: string,
  selectedChainId: number | null = Number(GYDS_CHAIN_ID),
  selectedNetworkName = "GYDS Network",
  selectedNetworkType: NetworkType = "mainnet",
) {
  const [status,          setStatus]          = useState<DeployStatus>("idle");
  const [txHash,          setTxHash]          = useState<string | null>(null);
  const [contractAddress, setContractAddress] = useState<string | null>(null);
  const [error,           setError]           = useState<string | null>(null);
  const [deployer,        setDeployer]        = useState<string | null>(null);

  const deploy = async (params: DeployParams): Promise<DeployResult | null> => {
    let activeChainId: bigint | null = null;
    const ethereum = params.expectedDeployer
      ? await getEthereumProviderForAccount(params.expectedDeployer)
      : getEthereumProvider();
    if (!ethereum) {
      setError("Could not find the connected admin wallet. Reconnect the same authorized wallet, then try again.");
      setStatus("error");
      return null;
    }

    try {
      setStatus("connecting");
      setError(null);
      setTxHash(null);
      setContractAddress(null);

      const isTgyd = params.symbol.trim().toUpperCase() === "TGYD";
      const networkError = getTokenDeploymentNetworkError(
        params.symbol,
        selectedNetworkType,
        selectedChainId,
      );
      if (networkError) throw new Error(networkError);
      if (!/^\d+$/.test(params.initialSupply) || !/^\d+$/.test(params.maxSupply)) {
        throw new Error("Initial and maximum supply must be whole-token integers.");
      }
      if (BigInt(params.maxSupply) <= 0n || BigInt(params.initialSupply) > BigInt(params.maxSupply)) {
        throw new Error("Maximum supply must be positive and at least as large as the initial supply.");
      }
      if (isTgyd && BigInt(params.maxSupply) !== 1_000_000n) {
        throw new Error("TGYD requires its fixed 1,000,000-token supply cap.");
      }

      // Request accounts
      const provider = new BrowserProvider(ethereum as any);
      await provider.send("eth_requestAccounts", []);
      const signer = await provider.getSigner();
      if (params.expectedDeployer && signer.address.toLowerCase() !== params.expectedDeployer.toLowerCase()) {
        throw new Error("Connect the admin wallet that will own this token before deploying GYD.");
      }
      setDeployer(signer.address);

      // Confirm the selected RPC and wallet target the same chain. Custom RPC
      // chain IDs are discovered from the endpoint instead of guessed.
      const rpcProvider = new JsonRpcProvider(rpcUrl, undefined, { batchMaxCount: 1 });
      const rpcNetwork = await rpcProvider.getNetwork();
      const targetChainId = selectedChainId === null
        ? rpcNetwork.chainId
        : BigInt(selectedChainId);
      activeChainId = targetChainId;
      if (rpcNetwork.chainId !== targetChainId) {
        throw new Error(`Selected RPC is on chain ${rpcNetwork.chainId}; expected ${targetChainId}.`);
      }
      const targetChainHex = `0x${targetChainId.toString(16)}`;

      // Ensure we're on the selected GYDS network
      const network = await provider.getNetwork();
      if (network.chainId !== targetChainId) {
        setStatus("switching");
        const walletRpcUrls = selectedNetworkType === "custom" ? [rpcUrl]
          : (await fetchWalletRpcSettings(selectedNetworkType)).rpcUrls;
        await addGydsNetwork(walletRpcUrls, createWalletNetworkConfig(selectedNetworkType, targetChainId), ethereum);
        await ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: targetChainHex }] });
        // Re-acquire signer after switch
        const refreshed = new BrowserProvider(ethereum);
        const refreshedSigner = await refreshed.getSigner();
        if (params.expectedDeployer && refreshedSigner.address.toLowerCase() !== params.expectedDeployer.toLowerCase()) {
          throw new Error("The connected wallet changed. Reconnect the admin wallet that will own this token.");
        }
        setDeployer(refreshedSigner.address);

        // Deploy
        return await _deploy(refreshedSigner, params, targetChainId);
      }

      return await _deploy(signer, params, targetChainId);
    } catch (e: any) {
      setError(formatDeployError(
        e,
        selectedNetworkName,
        activeChainId ?? selectedChainId,
        getNativeCoinForNetwork(selectedNetworkType).symbol,
      ));
      setStatus("error");
      return null;
    }
  };

  const _deploy = async (signer: any, params: DeployParams, chainId: bigint): Promise<DeployResult | null> => {
    if (params.expectedDeployer && signer.address.toLowerCase() !== params.expectedDeployer.toLowerCase()) {
      throw new Error("The connected wallet does not match the authenticated admin wallet.");
    }
    setStatus("deploying");

    const balance = await signer.provider.getBalance(signer.address);
    if (balance === 0n) {
      throw new Error("NO_NATIVE_GYDS_FOR_GAS");
    }

    const isTgyd = params.symbol.trim().toUpperCase() === "TGYD";
    const artifact = isTgyd ? TGYD_TOKEN_ARTIFACT : TOKEN_ARTIFACT;
    const factory = new ContractFactory(artifact.abi, artifact.bytecode, signer);
    const contract = isTgyd
      ? await factory.deploy(
          params.name,
          params.symbol,
          params.decimals,
          BigInt(params.initialSupply),
          BigInt(params.maxSupply!),
          params.mintable,
        )
      : await factory.deploy(
          params.name,
          params.symbol,
          params.decimals,
          BigInt(params.initialSupply),
          BigInt(params.maxSupply),
          params.mintable,
        );

    const hash = contract.deploymentTransaction()?.hash ?? "";
    setTxHash(hash);
    setStatus("confirming");

    await contract.waitForDeployment();
    const addr = await contract.getAddress();
    const deploymentReceipt = await contract.deploymentTransaction()?.wait();
    setContractAddress(addr);
    setStatus("success");

    return {
      contractAddress: addr,
      txHash:          hash,
      name:            params.name,
      symbol:          params.symbol,
      decimals:        params.decimals,
      supply:          params.initialSupply,
      mintable:        params.mintable,
      ...(isTgyd ? { maxSupply: params.maxSupply } : {}),
      deployer: signer.address,
      deploymentBlock: deploymentReceipt?.blockNumber ?? null,
      deployedAt:      new Date().toISOString(),
    };
  };

  const reset = () => {
    setStatus("idle");
    setTxHash(null);
    setContractAddress(null);
    setError(null);
    setDeployer(null);
  };

  return { deploy, reset, status, txHash, contractAddress, error, deployer };
}

// ── ERC-20 balance fetcher ────────────────────────────────────────────────────
const ERC20_BALANCE_ABI = [
  "function balanceOf(address) view returns (uint256)",
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
  "function totalSupply() view returns (uint256)",
];

export interface TokenBalance {
  contractAddress: string;
  name: string;
  symbol: string;
  decimals: number;
  balance: bigint;
  totalSupply: bigint;
  error?: string;
}

export async function fetchTokenBalances(
  walletAddress: string,
  tokenAddresses: string[],
  rpcUrl: string,
): Promise<TokenBalance[]> {
  const provider = new JsonRpcProvider(rpcUrl, undefined, { batchMaxCount: 1 });
  const results: TokenBalance[] = [];

  await Promise.all(
    tokenAddresses.map(async (addr) => {
      try {
        const contract = new Contract(addr, ERC20_BALANCE_ABI, provider);
        const [name, symbol, decimals, balance, totalSupply] = await Promise.all([
          contract.name(),
          contract.symbol(),
          contract.decimals(),
          contract.balanceOf(walletAddress),
          contract.totalSupply(),
        ]);
        results.push({ contractAddress: addr, name, symbol, decimals: Number(decimals), balance, totalSupply });
      } catch (e: any) {
        results.push({
          contractAddress: addr,
          name: "Unknown",
          symbol: "???",
          decimals: 18,
          balance: 0n,
          totalSupply: 0n,
          error: e.message?.slice(0, 80),
        });
      }
    }),
  );

  return results.sort((a, b) => (b.balance > a.balance ? 1 : -1));
}
