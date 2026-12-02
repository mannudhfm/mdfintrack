import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import { paiseNumber } from "../domain/money.js";

export async function assertWorkspaceMoney(
  tx: Prisma.TransactionClient,
  workspaceId: string,
) {
  const [row] = await tx.$queryRaw<{ opening: string; ledger: string }[]>`
    SELECT
      (SELECT COALESCE(SUM(ABS(opening_balance)), 0)::text FROM account WHERE workspace_id = ${workspaceId}::uuid) AS opening,
      (SELECT COALESCE(SUM(amount_in_paise), 0)::text FROM ledger_transaction WHERE workspace_id = ${workspaceId}::uuid) AS ledger
  `;
  if (!row) throw new Error("Workspace monetary bounds could not be checked.");
  paiseNumber(row.opening);
  paiseNumber(row.ledger);
}

/** Call only after authorization. Perform transaction-dependent reads and writes through tx. */
export async function withWorkspaceWrite<T>(
  client: PrismaClient,
  workspaceId: string,
  operation: (tx: Prisma.TransactionClient) => Promise<T>,
  unchanged: (result: T) => boolean = () => false,
): Promise<T> {
  return client.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET LOCAL lock_timeout = '3s'`;
      await tx.$executeRaw`SET LOCAL statement_timeout = '12s'`;
      const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM workspace WHERE id = ${workspaceId}::uuid FOR UPDATE
    `;
      if (!rows.length) throw new Error("Workspace not found.");
      const result = await operation(tx);
      if (unchanged(result)) return result;
      await assertWorkspaceMoney(tx, workspaceId);
      await tx.$executeRaw`UPDATE workspace SET revision = revision + 1 WHERE id = ${workspaceId}::uuid`;
      return result;
    },
    { isolationLevel: "ReadCommitted", maxWait: 3000, timeout: 15000 },
  );
}
