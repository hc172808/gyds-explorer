import { describe, expect, it } from "vitest";
import { getWalletError } from "../wallet";
import { NETWORK_CHAIN_IDS } from "../networkConfig";

describe("wallet network errors", () => {
  it("explains when a Mainnet wallet action reaches the private Testnet RPC", () => {
    const error = new Error(
      `Wrong RPC chain ID: expected ${NETWORK_CHAIN_IDS.mainnet}, but the endpoint reports ${NETWORK_CHAIN_IDS.testnet}.`,
    );

    expect(getWalletError(error)).toContain("Select Testnet in the explorer’s network menu");
    expect(getWalletError(error)).toContain("Mainnet needs its own chain ID 198282 RPC");
  });

  it("preserves unrelated wallet errors", () => {
    expect(getWalletError(new Error("The request was rejected in your wallet.")))
      .toBe("The request was rejected in your wallet.");
  });

  it("explains unsupported token imports without blaming network setup", () => {
    const error = Object.assign(new Error("Unsupported method"), { code: 4200 });
    expect(getWalletError(error, "token")).toBe("This wallet does not support automatic token imports. Use the token contract, symbol and decimals in your wallet's manual import form.");
  });

  it("explains that a wallet cannot import an RPC with failed block reads", () => {
    expect(getWalletError(new Error("The selected RPC endpoint returned HTTP 502.")))
      .toContain("The RPC service could not reach a working node");
  });
});
