import { categories, categoryGroups } from '../db/schema.js';
import type { MemberWorkspace } from './memberWorkspace.js';

type CategoryGroupRow = Pick<typeof categoryGroups.$inferSelect, 'id' | 'kind'>;
type CategoryRow = Pick<typeof categories.$inferSelect, 'id' | 'groupId'>;

interface MonthlyCashflowTotals {
  month: string;
  incomeCents: number;
  spentCents: number;
  netCents: number;
  uncategorizedIncomeCents: number;
  uncategorizedExpenseCents: number;
}

interface AccountMonthCashflow {
  incomeCents: number;
  spentCents: number;
}

interface NormalizedMonthlyCashflow {
  expenseByCategoryMonth: Map<string, Map<string, number>>;
  cashflowByAccountMonth: Map<string, Map<string, AccountMonthCashflow>>;
  getMonthTotals(month: string): MonthlyCashflowTotals;
  getCategorySpentCents(categoryId: string, month: string): number;
  getCategoryIncomeCents(categoryId: string, month: string): number;
}

interface LoadMonthlyCashflowOptions {
  groups?: readonly CategoryGroupRow[];
  categories?: readonly CategoryRow[];
}

function emptyMonthTotals(month: string): MonthlyCashflowTotals {
  return {
    month,
    incomeCents: 0,
    spentCents: 0,
    netCents: 0,
    uncategorizedIncomeCents: 0,
    uncategorizedExpenseCents: 0,
  };
}

/**
 * Loads and normalizes monthly cashflow for `[startMonth, endMonth]` using a
 * single sign-conversion and aggregation rule shared by Budget and Reporting:
 * - Income categories contribute `+netCents` to `incomeCents`.
 * - Expense categories contribute `-netCents` to `spentCents` (so expenses are
 *   positive and refunds reduce spending).
 * - Archived categories are included in monthly totals and per-category series
 *   so Budget, Overview, and Trends reconcile by construction.
 * - Uncategorized non-transfer, non-split transactions are merged into monthly
 *   income/spent totals and tracked separately for reporting/budget summaries.
 */
export function loadMonthlyCashflow(
  workspace: MemberWorkspace,
  startMonth: string,
  endMonth: string,
  options?: LoadMonthlyCashflowOptions,
): NormalizedMonthlyCashflow {
  const groups = options?.groups ?? workspace.findAll(categoryGroups);
  const allCategories = options?.categories ?? workspace.findAll(categories);

  const groupKindById = new Map(groups.map((g) => [g.id, g.kind]));
  const categoryGroupById = new Map(allCategories.map((c) => [c.id, c.groupId]));

  const accountCatNets = workspace.loadAccountCategoryMonthNetAmounts(startMonth, endMonth);
  const uncatByAccountMonth = workspace.loadUncategorizedTotalsByAccountMonth(startMonth, endMonth);

  const byMonth = new Map<string, MonthlyCashflowTotals>();
  const expenseByCategoryMonth = new Map<string, Map<string, number>>();
  const incomeByCategoryMonth = new Map<string, Map<string, number>>();
  const cashflowByAccountMonth = new Map<string, Map<string, AccountMonthCashflow>>();

  function getOrCreateMonth(month: string): MonthlyCashflowTotals {
    let totals = byMonth.get(month);
    if (!totals) {
      totals = emptyMonthTotals(month);
      byMonth.set(month, totals);
    }
    return totals;
  }

  function addNestedMonthAmount(
    map: Map<string, Map<string, number>>,
    key: string,
    month: string,
    amountCents: number,
  ): void {
    let monthMap = map.get(key);
    if (!monthMap) {
      monthMap = new Map();
      map.set(key, monthMap);
    }
    monthMap.set(month, (monthMap.get(month) ?? 0) + amountCents);
  }

  function addAccountMonthCashflow(
    accountId: string,
    month: string,
    incomeDeltaCents: number,
    spentDeltaCents: number,
  ): void {
    let monthMap = cashflowByAccountMonth.get(accountId);
    if (!monthMap) {
      monthMap = new Map();
      cashflowByAccountMonth.set(accountId, monthMap);
    }
    const existing = monthMap.get(month);
    if (existing) {
      existing.incomeCents += incomeDeltaCents;
      existing.spentCents += spentDeltaCents;
    } else {
      monthMap.set(month, { incomeCents: incomeDeltaCents, spentCents: spentDeltaCents });
    }
  }

  for (const u of uncatByAccountMonth) {
    const totals = getOrCreateMonth(u.month);
    if (u.incomeCents > 0) {
      totals.uncategorizedIncomeCents += u.incomeCents;
      totals.incomeCents += u.incomeCents;
      addAccountMonthCashflow(u.accountId, u.month, u.incomeCents, 0);
    }
    if (u.expenseCents > 0) {
      totals.uncategorizedExpenseCents += u.expenseCents;
      totals.spentCents += u.expenseCents;
      addAccountMonthCashflow(u.accountId, u.month, 0, u.expenseCents);
    }
  }

  for (const row of accountCatNets) {
    const groupId = categoryGroupById.get(row.categoryId);
    const kind = (groupId ? groupKindById.get(groupId) : undefined) ?? 'expense';
    const totals = getOrCreateMonth(row.month);

    if (kind === 'income') {
      const receivedCents = row.netCents;
      totals.incomeCents += receivedCents;
      addNestedMonthAmount(incomeByCategoryMonth, row.categoryId, row.month, receivedCents);
      addAccountMonthCashflow(row.accountId, row.month, receivedCents, 0);
    } else {
      const spentCents = -row.netCents;
      totals.spentCents += spentCents;
      addNestedMonthAmount(expenseByCategoryMonth, row.categoryId, row.month, spentCents);
      addAccountMonthCashflow(row.accountId, row.month, 0, spentCents);
    }
  }

  for (const totals of byMonth.values()) {
    totals.netCents = totals.incomeCents - totals.spentCents;
  }

  return {
    expenseByCategoryMonth,
    cashflowByAccountMonth,
    getMonthTotals(month: string): MonthlyCashflowTotals {
      return byMonth.get(month) ?? emptyMonthTotals(month);
    },
    getCategorySpentCents(categoryId: string, month: string): number {
      return expenseByCategoryMonth.get(categoryId)?.get(month) ?? 0;
    },
    getCategoryIncomeCents(categoryId: string, month: string): number {
      return incomeByCategoryMonth.get(categoryId)?.get(month) ?? 0;
    },
  };
}
