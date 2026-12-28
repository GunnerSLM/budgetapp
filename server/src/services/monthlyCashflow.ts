import { categories, categoryGroups } from '../db/schema.js';
import type { MemberWorkspace } from './memberWorkspace.js';

type CategoryGroupRow = Pick<typeof categoryGroups.$inferSelect, 'id' | 'kind'>;
type CategoryRow = Pick<typeof categories.$inferSelect, 'id' | 'groupId'>;

export interface MonthlyCashflowTotals {
  month: string;
  incomeCents: number;
  spentCents: number;
  netCents: number;
  uncategorizedIncomeCents: number;
  uncategorizedExpenseCents: number;
}

export interface NormalizedMonthlyCashflow {
  expenseByCategoryMonth: Map<string, Map<string, number>>;
  getMonthTotals(month: string): MonthlyCashflowTotals;
  getCategorySpentCents(categoryId: string, month: string): number;
  getCategoryIncomeCents(categoryId: string, month: string): number;
}

export interface LoadMonthlyCashflowOptions {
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

  const netByCatMonth = workspace.loadCategoryMonthNetAmounts(startMonth, endMonth);
  const uncatByMonth = workspace.loadUncategorizedTotalsByMonth(startMonth, endMonth);

  const byMonth = new Map<string, MonthlyCashflowTotals>();
  const expenseByCategoryMonth = new Map<string, Map<string, number>>();
  const incomeByCategoryMonth = new Map<string, Map<string, number>>();

  function getOrCreateMonth(month: string): MonthlyCashflowTotals {
    let totals = byMonth.get(month);
    if (!totals) {
      totals = emptyMonthTotals(month);
      byMonth.set(month, totals);
    }
    return totals;
  }

  for (const u of uncatByMonth) {
    const totals = getOrCreateMonth(u.month);
    if (u.incomeCents > 0) {
      totals.uncategorizedIncomeCents += u.incomeCents;
      totals.incomeCents += u.incomeCents;
    }
    if (u.expenseCents > 0) {
      totals.uncategorizedExpenseCents += u.expenseCents;
      totals.spentCents += u.expenseCents;
    }
  }

  for (const [key, netCents] of netByCatMonth.entries()) {
    const sep = key.indexOf('|');
    const catId = key.slice(0, sep);
    const month = key.slice(sep + 1);
    const groupId = categoryGroupById.get(catId);
    const kind = (groupId ? groupKindById.get(groupId) : undefined) ?? 'expense';
    const totals = getOrCreateMonth(month);

    if (kind === 'income') {
      const receivedCents = netCents;
      totals.incomeCents += receivedCents;
      let monthMap = incomeByCategoryMonth.get(catId);
      if (!monthMap) {
        monthMap = new Map();
        incomeByCategoryMonth.set(catId, monthMap);
      }
      monthMap.set(month, (monthMap.get(month) ?? 0) + receivedCents);
    } else {
      const spentCents = -netCents;
      totals.spentCents += spentCents;
      let monthMap = expenseByCategoryMonth.get(catId);
      if (!monthMap) {
        monthMap = new Map();
        expenseByCategoryMonth.set(catId, monthMap);
      }
      monthMap.set(month, (monthMap.get(month) ?? 0) + spentCents);
    }
  }

  for (const totals of byMonth.values()) {
    totals.netCents = totals.incomeCents - totals.spentCents;
  }

  return {
    expenseByCategoryMonth,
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
