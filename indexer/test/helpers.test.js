const test = require("node:test");
const assert = require("node:assert/strict");
const {
  normalizeRpcUrl,
  assertExpectedChainId,
  advanceIndexedBlock,
  decodeTransferLog,
  withTransaction,
} = require("../helpers");

test("RPC endpoints must be absolute HTTP(S) URLs", () => {
  assert.equal(normalizeRpcUrl("/api/rpc"), null);
  assert.equal(normalizeRpcUrl("ws://node.example"), null);
  assert.equal(normalizeRpcUrl("https://node.example/rpc"), "https://node.example/rpc");
});

test("indexer accepts only its configured chain ID", () => {
  assert.equal(assertExpectedChainId("0x3068a", 198282), 198282n);
  assert.throws(() => assertExpectedChainId("0x30689", 198282), /Wrong chain ID/);
});

test("indexer cursor advances one successfully indexed block at a time", () => {
  assert.equal(advanceIndexedBlock(100, 101), 101);
  assert.throws(() => advanceIndexedBlock(100, 102), /Refusing to skip blocks/);
});

test("decodes and validates indexed ERC-20 Transfer logs without losing base-unit precision", () => {
  const log = decodeTransferLog({
    address: "0x1111111111111111111111111111111111111111",
    topics: [
      "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
      `0x${"0".repeat(24)}2222222222222222222222222222222222222222`,
      `0x${"0".repeat(24)}3333333333333333333333333333333333333333`,
    ],
    data: "0x00000000000000000000000000000000000000000000000000000000000004d2",
    transactionHash: `0x${"a".repeat(64)}`,
    blockNumber: "0x10",
    transactionIndex: "0x2",
    logIndex: "0x3",
  });
  assert.deepEqual(log, {
    tokenAddress: "0x1111111111111111111111111111111111111111",
    transactionHash: `0x${"a".repeat(64)}`,
    logIndex: 3,
    blockNumber: 16,
    transactionIndex: 2,
    fromAddress: "0x2222222222222222222222222222222222222222",
    toAddress: "0x3333333333333333333333333333333333333333",
    amount: "1234",
  });
  assert.equal(decodeTransferLog({ ...log, removed: true }), null);
  assert.equal(decodeTransferLog({ ...log, topics: [] }), null);
});

test("database transaction commits and releases its client on success", async () => {
  const calls = [];
  const client = {
    query: async (statement) => calls.push(statement),
    release: () => calls.push("RELEASE"),
  };
  const pool = { connect: async () => client };

  const result = await withTransaction(pool, async (transaction) => {
    assert.equal(transaction, client);
    calls.push("WRITE BLOCK DATA");
    return "saved";
  });

  assert.equal(result, "saved");
  assert.deepEqual(calls, ["BEGIN", "WRITE BLOCK DATA", "COMMIT", "RELEASE"]);
});

test("database transaction rolls back and releases its client on failure", async () => {
  const calls = [];
  const client = {
    query: async (statement) => calls.push(statement),
    release: () => calls.push("RELEASE"),
  };
  const pool = { connect: async () => client };

  await assert.rejects(
    withTransaction(pool, async () => {
      calls.push("WRITE BLOCK DATA");
      throw new Error("database write failed");
    }),
    /database write failed/,
  );

  assert.deepEqual(calls, ["BEGIN", "WRITE BLOCK DATA", "ROLLBACK", "RELEASE"]);
});
