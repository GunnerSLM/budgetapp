import { and, eq, gte, isNotNull, isNull, lte, sql, type SQL } from 'drizzle-orm';
import type { AppDatabase } from '../db/index.js';
import { transactions, transactionSplits } from '../db/schema.js';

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

/**
 * Computes net transaction amounts (in cents) per (categoryId, YYYY-MM)
 * across non-transfer standard transactions and split transactions.
 * Note: Expense transactions have negative amountCents, income positive.
 */
export function loadCategoryMonthNetAmounts(
  db: AppDatabase,
  memberId: string,
  startMonth: string,
  endMonth: string,
): Map<string, number> {
  const startDate = `${startMonth}-01`;
  const endDate = `${endMonth}-31`;
  const result = new Map<string, number>();

  // 1. Direct (non-split) categorized non-transfer transactions
  const directRows = db
    .select({
      categoryId: transactions.categoryId,
      month: sql<string>`substr(${transactions.date}, 1, 7)`,
      netCents: sql<number>`COALESCE(SUM(${transactions.amountCents}), 0)`,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.memberId, memberId),
        eq(transactions.isTransfer, false),
        isNotNull(transactions.categoryId),
        gte(transactions.date, startDate),
        lte(transactions.date, endDate),
      ),
    )
    .groupBy(transactions.categoryId, sql`substr(${transactions.date}, 1, 7)`)
    .all();

  for (const r of directRows) {
    if (!r.categoryId) continue;
    const key = `${r.categoryId}|${r.month}`;
    result.set(key, (result.get(key) ?? 0) + Number(r.netCents ?? 0));
  }

  // 2. Split transactions (non-transfer)
  const splitRows = db
    .select({
      categoryId: transactionSplits.categoryId,
      month: sql<string>`substr(${transactions.date}, 1, 7)`,
      netCents: sql<number>`COALESCE(SUM(${transactionSplits.amountCents}), 0)`,
    })
    .from(transactionSplits)
    .innerJoin(transactions, eq(transactionSplits.transactionId, transactions.id))
    .where(
      and(
        eq(transactions.memberId, memberId),
        eq(transactions.isTransfer, false),
        gte(transactions.date, startDate),
        lte(transactions.date, endDate),
      ),
    )
    .groupBy(transactionSplits.categoryId, sql`substr(${transactions.date}, 1, 7)`)
    .all();

  for (const r of splitRows) {
    const key = `${r.categoryId}|${r.month}`;
    result.set(key, (result.get(key) ?? 0) + Number(r.netCents ?? 0));
  }

  return result;
}

export interface UncategorizedMonthTotals {
  month: string;
  expenseCents: number;
  incomeCents: number;
}

/**
 * Aggregates uncategorized income and expense totals per month directly in SQL.
 */
export function loadUncategorizedTotalsByMonth(
  db: AppDatabase,
  memberId: string,
  startMonth: string,
  endMonth: string,
): UncategorizedMonthTotals[] {
  const startDate = `${startMonth}-01`;
  const endDate = `${endMonth}-31`;

  const rows = db
    .select({
      month: sql<string>`substr(${transactions.date}, 1, 7)`,
      expenseCents: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.amountCents} < 0 THEN -${transactions.amountCents} ELSE 0 END), 0)`,
      incomeCents: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.amountCents} > 0 THEN ${transactions.amountCents} ELSE 0 END), 0)`,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.memberId, memberId),
        uncategorizedTransactionCondition(),
        gte(transactions.date, startDate),
        lte(transactions.date, endDate),
      ),
    )
    .groupBy(sql`substr(${transactions.date}, 1, 7)`)
    .all();

  return rows.map((r) => ({
    month: r.month,
    expenseCents: Number(r.expenseCents ?? 0),
    incomeCents: Number(r.incomeCents ?? 0),
  }));
}
