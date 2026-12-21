import { Router } from "express";
import { sql } from "drizzle-orm";
import { db } from "@workspace/db";

const router = Router();
const INDEXED_CHAIN_ID = 198282;
const ADDRESS_PATTERN = /^0x[a-fA-F0-9]{40}$/;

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

export default router;
