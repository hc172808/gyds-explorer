function normalizeRpcUrl(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function assertExpectedChainId(actualHex, expectedChainId) {
  let actual;
  try {
    actual = BigInt(actualHex);
  } catch {
    throw new Error(`RPC returned an invalid chain ID: ${String(actualHex)}`);
  }

  if (actual !== BigInt(expectedChainId)) {
    throw new Error(`Wrong chain ID: expected ${BigInt(expectedChainId)}, received ${actual}`);
  }
  return actual;
}

function advanceIndexedBlock(currentBlock, nextBlock) {
  if (!Number.isSafeInteger(currentBlock) || !Number.isSafeInteger(nextBlock)) {
    throw new Error("Block cursor must use safe integer values.");
  }
  if (nextBlock !== currentBlock + 1) {
    throw new Error(`Refusing to skip blocks: expected ${currentBlock + 1}, received ${nextBlock}`);
  }
  return nextBlock;
}

const TRANSFER_EVENT_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

function decodeTransferLog(log) {
  if (!log || log.removed || !Array.isArray(log.topics) || log.topics.length !== 3) return null;
  if (String(log.topics[0]).toLowerCase() !== TRANSFER_EVENT_TOPIC) return null;
  if (!/^0x[0-9a-f]{64}$/i.test(log.topics[1]) || !/^0x[0-9a-f]{64}$/i.test(log.topics[2])) return null;
  if (!/^0x[0-9a-f]{64}$/i.test(log.data) || !/^0x[0-9a-f]{40}$/i.test(log.address)) return null;
  if (!/^0x[0-9a-f]{64}$/i.test(log.transactionHash)) return null;
  const blockNumber = Number.parseInt(log.blockNumber, 16);
  const transactionIndex = Number.parseInt(log.transactionIndex, 16);
  const logIndex = Number.parseInt(log.logIndex, 16);
  if (![blockNumber, transactionIndex, logIndex].every(Number.isSafeInteger)) return null;
  return {
    tokenAddress: log.address.toLowerCase(),
    transactionHash: log.transactionHash.toLowerCase(),
    logIndex,
    blockNumber,
    transactionIndex,
    fromAddress: `0x${log.topics[1].slice(-40)}`.toLowerCase(),
    toAddress: `0x${log.topics[2].slice(-40)}`.toLowerCase(),
    amount: BigInt(log.data).toString(),
  };
}

async function withTransaction(pool, operation) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await operation(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

module.exports = {
  normalizeRpcUrl,
  assertExpectedChainId,
  advanceIndexedBlock,
  decodeTransferLog,
  withTransaction,
};
