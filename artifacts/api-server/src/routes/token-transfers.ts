import { Router } from "express";
import { sql } from "drizzle-orm";
import { db } from "@workspace/db";

const router = Router();
const INDEXED_CHAIN_ID = 198282;
const ADDRESS_PATTERN = /^0x[a-fA-F0-9]{40}$/;
const ACTIVITY_LIMIT = 50;

type ActivityRow = {
  hash: string;
  block_number: string | number;
  from_address: string;
  to_address: string | null;
  value: string | null;
  token_address?: string;
};

router.get("/token-transfers", async (req, res) => {
  const token = typeof req.query.token === "string" ? req.query.token.trim() : "";
  const chainId = Number(req.query.chainId);
  const limit = Number(req.query.limit ?? 100);
  const offset = Number(req.query.offset ?? 0);

  if (!ADDRESS_PATTERN.test(token) || chainId !== INDEXED_CHAIN_ID) {
    res.status(400).json({ error: "A valid token address and indexed chain ID are required." });
    return;
  }
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(offset) || offset < 0) {
    res.status(400).json({ error: "Pagination must use a limit from 1 to 100 and a non-negative offset." });
    return;
  }

  try {
    const [transferRows, countRows, stateRows] = await Promise.all([
      db.execute(sql`
        SELECT transaction_hash, log_index, block_number, from_address, to_address, amount
        FROM token_transfers
        WHERE chain_id = ${INDEXED_CHAIN_ID} AND token_address = ${token.toLowerCase()}
        ORDER BY block_number DESC, log_index DESC
        LIMIT ${limit} OFFSET ${offset}
      `),
      db.execute(sql`
        SELECT COUNT(*)::text AS total FROM token_transfers
        WHERE chain_id = ${INDEXED_CHAIN_ID} AND token_address = ${token.toLowerCase()}
      `),
      db.execute(sql`
        SELECT indexed_through, updated_at FROM token_transfer_index_state
        WHERE chain_id = ${INDEXED_CHAIN_ID}
      `),
    ]);
    const state = stateRows.rows[0] as { indexed_through?: string | number; updated_at?: Date } | undefined;
    const total = String((countRows.rows[0] as { total?: string } | undefined)?.total ?? "0");
    res.json({
      chainId: INDEXED_CHAIN_ID,
      tokenAddress: token.toLowerCase(),
      indexedThrough: Number(state?.indexed_through ?? -1),
      updatedAt: state?.updated_at ?? null,
      total,
      limit,
      offset,
      transfers: transferRows.rows.map((row) => {
        const transfer = row as {
          transaction_hash: string;
          log_index: number;
          block_number: string | number;
          from_address: string;
          to_address: string;
          amount: string;
        };
        return {
          hash: transfer.transaction_hash,
          index: transfer.log_index,
          block: Number(transfer.block_number),
          from: transfer.from_address,
          to: transfer.to_address,
          amount: transfer.amount,
          type: transfer.from_address === "0x0000000000000000000000000000000000000000"
            ? "mint"
            : transfer.to_address === "0x0000000000000000000000000000000000000000"
              ? "burn"
              : "transfer",
        };
      }),
    });
  } catch (error) {
    req.log?.error({ err: error }, "Failed to load indexed token transfers");
    res.status(503).json({ error: "Token transfer index is not available yet." });
  }
});

// Native coin transactions and token transfers for one wallet, newest first.
router.get("/address-activity", async (req, res) => {
  const address = typeof req.query.address === "string" ? req.query.address.trim().toLowerCase() : "";
  if (!ADDRESS_PATTERN.test(address)) {
    res.status(400).json({ error: "A valid address is required." });
    return;
  }

  try {
    const [nativeRows, tokenRows, headRows] = await Promise.all([
      db.execute(sql`
        SELECT hash, block_number, from_address, to_address, value FROM transactions
        WHERE from_address = ${address} OR to_address = ${address}
        ORDER BY block_number DESC, transaction_index DESC
        LIMIT ${ACTIVITY_LIMIT}
      `),
      db.execute(sql`
        SELECT transaction_hash AS hash, block_number, from_address, to_address, amount AS value, token_address
        FROM token_transfers
        WHERE chain_id = ${INDEXED_CHAIN_ID} AND (from_address = ${address} OR to_address = ${address})
        ORDER BY block_number DESC, log_index DESC
        LIMIT ${ACTIVITY_LIMIT}
      `),
      db.execute(sql`SELECT MAX(number) AS head FROM blocks`),
    ]);
    const tokens = tokenRows.rows as ActivityRow[];
    const tokenHashes = new Set(tokens.map((row) => row.hash.toLowerCase()));
    // A token send is also a 0 GYDS transaction: list it once, as the token.
    const native = (nativeRows.rows as ActivityRow[]).filter(
      (row) => row.value !== "0" || !tokenHashes.has(row.hash.toLowerCase()),
    );
    const head = (headRows.rows[0] as { head?: string | number | null } | undefined)?.head;
    res.json({
      indexedThrough: Number(head ?? 0),
      items: [...tokens, ...native]
        .sort((a, b) => Number(b.block_number) - Number(a.block_number))
        .slice(0, ACTIVITY_LIMIT)
        .map((row) => ({
          hash: row.hash,
          block: Number(row.block_number),
          from: row.from_address,
          to: row.to_address,
          amount: String(row.value ?? "0"),
          token: row.token_address ?? null,
        })),
    });
  } catch (error) {
    req.log?.error({ err: error }, "Failed to load address activity");
    res.status(503).json({ error: "Activity index is not available yet." });
  }
});

export default router;
