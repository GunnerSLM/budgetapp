import { and, eq, isNull, sql, type SQL } from 'drizzle-orm';
import { transactions } from '../db/schema.js';

/**
 * Canonical predicate for uncategorized non-transfer, non-split transactions.
 */
export function uncategorizedTransactionCondition(): SQL {
  return and(
    eq(transactions.isTransfer, false),
    isNull(transactions.categoryId),
    sql`NOT EXISTS (SELECT 1 FROM transaction_splits WHERE transaction_splits.transaction_id = ${transactions.id})`,
  )!;
}

export interface UncategorizedMonthTotals {
  month: string;
  expenseCents: number;
  incomeCents: number;
}
