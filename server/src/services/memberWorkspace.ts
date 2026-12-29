import crypto from 'node:crypto';
import { and, eq, gte, inArray, isNotNull, isNull, lte, sql, type SQL } from 'drizzle-orm';
import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core';
import type { AccountWithBalance } from '@budgetapp/shared';
import type { AppDatabase } from '../db/index.js';
import {
  accounts,
  categories,
  categorizationRules,
  categoryGroups,
  importProfiles,
  monthlyBudgets,
  recurringItems,
  settings,
  transactions,
  transactionSplits,
} from '../db/schema.js';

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

interface UncategorizedMonthTotals {
  month: string;
  expenseCents: number;
  incomeCents: number;
}

interface AccountCategoryMonthNet {
  accountId: string;
  categoryId: string;
  month: string;
  netCents: number;
}

interface AccountMonthIncome {
  accountId: string;
  month: string;
  incomeCents: number;
}

type MemberScopedTable =
  | typeof settings
  | typeof accounts
  | typeof categoryGroups
  | typeof categories
  | typeof monthlyBudgets
  | typeof recurringItems
  | typeof transactions
  | typeof categorizationRules
  | typeof importProfiles;

type MemberEntityTable = Exclude<MemberScopedTable, typeof settings>;

type DbTransaction = Parameters<Parameters<AppDatabase['transaction']>[0]>[0];
type DbHandle = AppDatabase | DbTransaction;

interface FindAllOptions {
  where?: SQL;
  orderBy?: (SQL | AnySQLiteColumn)[];
  limit?: number;
  offset?: number;
}

interface SplitInsertInput {
  categoryId: string;
  amountCents: number;
  memo?: string | null;
}

export class WorkspaceOwnershipError extends Error {
  constructor(
    public readonly field: string,
    public readonly referenceId: string,
  ) {
    super(`Referenced ${field} (${referenceId}) does not belong to this Member workspace`);
    this.name = 'WorkspaceOwnershipError';
  }
}

export interface MemberWorkspace {
  findAll<T extends MemberScopedTable>(table: T, options?: FindAllOptions): T['$inferSelect'][];
  findById<T extends MemberEntityTable>(table: T, id: string): T['$inferSelect'] | undefined;
  findFirst<T extends MemberScopedTable>(table: T, where?: SQL): T['$inferSelect'] | undefined;
  count<T extends MemberScopedTable>(table: T, where?: SQL): number;
  insert<T extends MemberScopedTable>(
    table: T,
    values: Omit<T['$inferInsert'], 'memberId'>,
  ): T['$inferSelect'];
  updateById<T extends MemberEntityTable>(
    table: T,
    id: string,
    values: Partial<Omit<T['$inferInsert'], 'id' | 'memberId'>>,
  ): T['$inferSelect'] | undefined;
  updateWhere<T extends MemberScopedTable>(
    table: T,
    where: SQL | undefined,
    values: Partial<Omit<T['$inferInsert'], 'memberId'>>,
  ): void;
  deleteById<T extends MemberEntityTable>(table: T, id: string): void;
  deleteWhere<T extends MemberScopedTable>(table: T, where: SQL): void;
  allExist<T extends MemberEntityTable>(table: T, ids: string[]): boolean;
  transaction<R>(fn: (txWorkspace: MemberWorkspace) => R): R;

  // Settings
  getOrCreateSettings(): typeof settings.$inferSelect;
  updateSettings(
    values: Partial<Pick<typeof settings.$inferInsert, 'currencyCode' | 'locale' | 'theme'>>,
  ): typeof settings.$inferSelect;

  // Hydration lookup maps
  getAccountNameMap(): Map<string, string>;
  getCategoryNameMap(): Map<string, string>;

  // Account balances
  getAccountWithBalance(id: string): AccountWithBalance | null;
  listAccountsWithBalances(includeArchived: boolean): AccountWithBalance[];

  // Splits (scoped via parent transaction's memberId)
  listSplitsForTransactions(txIds: string[]): (typeof transactionSplits.$inferSelect)[];
  replaceSplitsForTransaction(txId: string, splits: SplitInsertInput[]): void;
  hasSplitReferencingCategories(categoryIds: string[]): boolean;

  // Monthly financial aggregates & uncategorized queries
  loadCategoryMonthNetAmounts(startMonth: string, endMonth: string): Map<string, number>;
  loadAccountCategoryMonthNetAmounts(
    startMonth: string,
    endMonth: string,
  ): AccountCategoryMonthNet[];
  loadUncategorizedTotalsByMonth(startMonth: string, endMonth: string): UncategorizedMonthTotals[];
  loadUncategorizedIncomeByAccountMonth(
    startMonth: string,
    endMonth: string,
  ): AccountMonthIncome[];
  countUncategorizedTransactionsForMonth(month: string): number;
  listUncategorizedTransactions(): (typeof transactions.$inferSelect)[];
}

const FK_FIELD_TABLES: Record<string, MemberEntityTable> = {
  accountId: accounts,
  categoryId: categories,
  groupId: categoryGroups,
  assignCategoryId: categories,
  recurringItemId: recurringItems,
  transferPeerId: transactions,
};

export function createMemberWorkspace(db: DbHandle, memberId: string): MemberWorkspace {
  function scopedWhere(table: MemberScopedTable, extra?: SQL): SQL {
    return extra ? and(eq(table.memberId, memberId), extra)! : eq(table.memberId, memberId);
  }

  function assertOwnedReferences(values: Record<string, unknown>): void {
    for (const [field, refTable] of Object.entries(FK_FIELD_TABLES)) {
      const refId = values[field];
      if (typeof refId === 'string' && refId.length > 0) {
        const owned = db
          .select({ id: refTable.id })
          .from(refTable)
          .where(and(eq(refTable.id, refId), eq(refTable.memberId, memberId)))
          .get();
        if (!owned) {
          throw new WorkspaceOwnershipError(field, refId);
        }
      }
    }
  }

  function queryAccountsWithBalances(extraWhere?: SQL): AccountWithBalance[] {
    const rows = db
      .select({
        id: accounts.id,
        name: accounts.name,
        type: accounts.type,
        openingBalanceCents: accounts.openingBalanceCents,
        openingBalanceDate: accounts.openingBalanceDate,
        isArchived: accounts.isArchived,
        createdAt: accounts.createdAt,
        txSum: sql<number>`COALESCE(SUM(${transactions.amountCents}), 0)`,
        lastTransactionDate: sql<string | null>`MAX(${transactions.date})`,
        transactionCount: sql<number>`COUNT(${transactions.id})`,
      })
      .from(accounts)
      .leftJoin(
        transactions,
        and(eq(transactions.accountId, accounts.id), eq(transactions.memberId, memberId)),
      )
      .where(scopedWhere(accounts, extraWhere))
      .groupBy(accounts.id)
      .all();

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      type: r.type,
      openingBalanceCents: r.openingBalanceCents,
      openingBalanceDate: r.openingBalanceDate,
      isArchived: r.isArchived,
      createdAt: r.createdAt,
      balanceCents: r.openingBalanceCents + Number(r.txSum ?? 0),
      lastTransactionDate: r.lastTransactionDate ?? null,
      transactionCount: Number(r.transactionCount ?? 0),
    }));
  }

  const workspace: MemberWorkspace = {
    findAll<T extends MemberScopedTable>(
      table: T,
      options?: FindAllOptions,
    ): T['$inferSelect'][] {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let query: any = db.select().from(table).where(scopedWhere(table, options?.where));
      if (options?.orderBy && options.orderBy.length > 0) {
        query = query.orderBy(...options.orderBy);
      }
      if (options?.limit !== undefined) {
        query = query.limit(options.limit);
      }
      if (options?.offset !== undefined) {
        query = query.offset(options.offset);
      }
      return query.all() as T['$inferSelect'][];
    },

    findById<T extends MemberEntityTable>(table: T, id: string): T['$inferSelect'] | undefined {
      return db
        .select()
        .from(table)
        .where(and(eq(table.id, id), eq(table.memberId, memberId)))
        .get() as T['$inferSelect'] | undefined;
    },

    findFirst<T extends MemberScopedTable>(table: T, where?: SQL): T['$inferSelect'] | undefined {
      return db
        .select()
        .from(table)
        .where(scopedWhere(table, where))
        .get() as T['$inferSelect'] | undefined;
    },

    count<T extends MemberScopedTable>(table: T, where?: SQL): number {
      const row = db
        .select({ count: sql<number>`COUNT(*)` })
        .from(table)
        .where(scopedWhere(table, where))
        .get();
      return Number(row?.count ?? 0);
    },

    insert<T extends MemberScopedTable>(
      table: T,
      values: Omit<T['$inferInsert'], 'memberId'>,
    ): T['$inferSelect'] {
      assertOwnedReferences(values as Record<string, unknown>);
      const row = db
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .insert(table as any)
        .values({ ...values, memberId })
        .returning()
        .get();
      return row as T['$inferSelect'];
    },

    updateById<T extends MemberEntityTable>(
      table: T,
      id: string,
      values: Partial<Omit<T['$inferInsert'], 'id' | 'memberId'>>,
    ): T['$inferSelect'] | undefined {
      assertOwnedReferences(values as Record<string, unknown>);
      const row = db
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .update(table as any)
        .set(values)
        .where(and(eq(table.id, id), eq(table.memberId, memberId)))
        .returning()
        .get();
      return row as T['$inferSelect'] | undefined;
    },

    updateWhere<T extends MemberScopedTable>(
      table: T,
      where: SQL | undefined,
      values: Partial<Omit<T['$inferInsert'], 'memberId'>>,
    ): void {
      assertOwnedReferences(values as Record<string, unknown>);
      db
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .update(table as any)
        .set(values)
        .where(scopedWhere(table, where))
        .run();
    },

    deleteById<T extends MemberEntityTable>(table: T, id: string): void {
      db.delete(table)
        .where(and(eq(table.id, id), eq(table.memberId, memberId)))
        .run();
    },

    deleteWhere<T extends MemberScopedTable>(table: T, where: SQL): void {
      db.delete(table).where(scopedWhere(table, where)).run();
    },

    allExist<T extends MemberEntityTable>(table: T, ids: string[]): boolean {
      const uniqueIds = Array.from(new Set(ids));
      if (uniqueIds.length === 0) return true;
      const found = db
        .select({ id: table.id })
        .from(table)
        .where(and(eq(table.memberId, memberId), inArray(table.id, uniqueIds)))
        .all();
      return found.length === uniqueIds.length;
    },

    transaction<R>(fn: (txWorkspace: MemberWorkspace) => R): R {
      return db.transaction((tx) => fn(createMemberWorkspace(tx, memberId)));
    },

    getOrCreateSettings() {
      const row = db.select().from(settings).where(eq(settings.memberId, memberId)).get();
      if (row) return row;
      return db
        .insert(settings)
        .values({ memberId, currencyCode: 'USD', locale: 'en-US', theme: 'system' })
        .returning()
        .get();
    },

    updateSettings(values) {
      workspace.getOrCreateSettings();
      return db
        .update(settings)
        .set(values)
        .where(eq(settings.memberId, memberId))
        .returning()
        .get()!;
    },

    getAccountNameMap() {
      const rows = db
        .select({ id: accounts.id, name: accounts.name })
        .from(accounts)
        .where(eq(accounts.memberId, memberId))
        .all();
      return new Map(rows.map((a) => [a.id, a.name]));
    },

    getCategoryNameMap() {
      const rows = db
        .select({ id: categories.id, name: categories.name })
        .from(categories)
        .where(eq(categories.memberId, memberId))
        .all();
      return new Map(rows.map((c) => [c.id, c.name]));
    },

    getAccountWithBalance(id: string): AccountWithBalance | null {
      return queryAccountsWithBalances(eq(accounts.id, id))[0] ?? null;
    },

    listAccountsWithBalances(includeArchived: boolean): AccountWithBalance[] {
      const extraWhere = includeArchived ? undefined : eq(accounts.isArchived, false);
      return queryAccountsWithBalances(extraWhere).sort((a, b) => a.name.localeCompare(b.name));
    },

    listSplitsForTransactions(txIds: string[]) {
      if (txIds.length === 0) return [];
      const rows = db
        .select({
          id: transactionSplits.id,
          transactionId: transactionSplits.transactionId,
          categoryId: transactionSplits.categoryId,
          amountCents: transactionSplits.amountCents,
          memo: transactionSplits.memo,
        })
        .from(transactionSplits)
        .innerJoin(transactions, eq(transactionSplits.transactionId, transactions.id))
        .where(
          and(eq(transactions.memberId, memberId), inArray(transactionSplits.transactionId, txIds)),
        )
        .all();
      return rows;
    },

    replaceSplitsForTransaction(txId: string, splits: SplitInsertInput[]) {
      const owned = db
        .select({ id: transactions.id })
        .from(transactions)
        .where(and(eq(transactions.id, txId), eq(transactions.memberId, memberId)))
        .get();
      if (!owned) return;

      for (const s of splits) {
        assertOwnedReferences({ categoryId: s.categoryId });
      }

      db.delete(transactionSplits).where(eq(transactionSplits.transactionId, txId)).run();
      for (const s of splits) {
        db.insert(transactionSplits)
          .values({
            id: crypto.randomUUID(),
            transactionId: txId,
            categoryId: s.categoryId,
            amountCents: s.amountCents,
            memo: s.memo ?? null,
          })
          .run();
      }
    },

    hasSplitReferencingCategories(categoryIds: string[]): boolean {
      if (categoryIds.length === 0) return false;
      const row = db
        .select({ id: transactionSplits.id })
        .from(transactionSplits)
        .innerJoin(transactions, eq(transactionSplits.transactionId, transactions.id))
        .where(
          and(
            eq(transactions.memberId, memberId),
            inArray(transactionSplits.categoryId, categoryIds),
          ),
        )
        .limit(1)
        .get();
      return Boolean(row);
    },

    loadCategoryMonthNetAmounts(startMonth: string, endMonth: string): Map<string, number> {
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
    },

    loadAccountCategoryMonthNetAmounts(
      startMonth: string,
      endMonth: string,
    ): AccountCategoryMonthNet[] {
      const startDate = `${startMonth}-01`;
      const endDate = `${endMonth}-31`;
      const byKey = new Map<string, AccountCategoryMonthNet>();

      const addRow = (accountId: string, categoryId: string, month: string, netCents: number) => {
        const key = `${accountId}|${categoryId}|${month}`;
        const existing = byKey.get(key);
        if (existing) {
          existing.netCents += netCents;
        } else {
          byKey.set(key, { accountId, categoryId, month, netCents });
        }
      };

      // 1. Direct (non-split) categorized non-transfer transactions
      const directRows = db
        .select({
          accountId: transactions.accountId,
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
        .groupBy(
          transactions.accountId,
          transactions.categoryId,
          sql`substr(${transactions.date}, 1, 7)`,
        )
        .all();

      for (const r of directRows) {
        if (!r.categoryId) continue;
        addRow(r.accountId, r.categoryId, r.month, Number(r.netCents ?? 0));
      }

      // 2. Category Split transactions (non-transfer, attributed to parent transaction's Account)
      const splitRows = db
        .select({
          accountId: transactions.accountId,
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
        .groupBy(
          transactions.accountId,
          transactionSplits.categoryId,
          sql`substr(${transactions.date}, 1, 7)`,
        )
        .all();

      for (const r of splitRows) {
        addRow(r.accountId, r.categoryId, r.month, Number(r.netCents ?? 0));
      }

      return Array.from(byKey.values());
    },

    loadUncategorizedTotalsByMonth(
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
    },

    loadUncategorizedIncomeByAccountMonth(
      startMonth: string,
      endMonth: string,
    ): AccountMonthIncome[] {
      const startDate = `${startMonth}-01`;
      const endDate = `${endMonth}-31`;

      const rows = db
        .select({
          accountId: transactions.accountId,
          month: sql<string>`substr(${transactions.date}, 1, 7)`,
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
        .groupBy(transactions.accountId, sql`substr(${transactions.date}, 1, 7)`)
        .all();

      return rows
        .map((r) => ({
          accountId: r.accountId,
          month: r.month,
          incomeCents: Number(r.incomeCents ?? 0),
        }))
        .filter((r) => r.incomeCents > 0);
    },

    countUncategorizedTransactionsForMonth(month: string): number {
      return workspace.count(
        transactions,
        and(
          uncategorizedTransactionCondition(),
          gte(transactions.date, `${month}-01`),
          lte(transactions.date, `${month}-31`),
        ),
      );
    },

    listUncategorizedTransactions() {
      return workspace.findAll(transactions, {
        where: uncategorizedTransactionCondition(),
      });
    },
  };

  return workspace;
}
