import { listMonthsInclusive } from '@budgetapp/shared';
import type { DemoState } from './types';

export const FALLBACK_COLORS = [
  '#3D7A5A',
  '#C4513B',
  '#C88A2E',
  '#4A7C9B',
  '#8B6D9C',
  '#5C8D73',
  '#B86B52',
  '#6E7F80',
] as const;

export const UNCATEGORIZED_COLOR = '#C88A2E';

interface MonthlyCashflowTotals {
  month: string;
  incomeCents: number;
  spentCents: number;
  netCents: number;
  uncategorizedExpenseCents: number;
  uncategorizedIncomeCents: number;
}

interface CategoryExpenseSeries {
  categoryId: string;
  totalSpentCents: number;
  monthlySeries: { month: string; spentCents: number }[];
}

interface AccountCashflowSeries {
  accountId: string;
  totalIncomeCents: number;
  totalSpentCents: number;
  netSavingsCents: number;
  monthlySeries: {
    month: string;
    incomeCents: number;
    spentCents: number;
    netCents: number;
  }[];
}

export interface DemoMonthlyCashflow {
  readonly startMonth: string;
  readonly endMonth: string;
  getMonthTotals(month: string): MonthlyCashflowTotals;
  getCategorySpentCents(categoryId: string, month: string): number;
  getCategoryIncomeCents(categoryId: string, month: string): number;
  listPositiveCategoryExpenses(months?: readonly string[]): CategoryExpenseSeries[];
  listAccountCashflowSeries(months?: readonly string[]): AccountCashflowSeries[];
}

function emptyMonthTotals(month: string): MonthlyCashflowTotals {
  return {
    month,
    incomeCents: 0,
    spentCents: 0,
    netCents: 0,
    uncategorizedExpenseCents: 0,
    uncategorizedIncomeCents: 0,
  };
}

/**
 * In-memory equivalent of `MemberWorkspace.loadMonthlyCashflow` shared across
 * Overview (#56), Budgets (#59), and Trends (#60) so all three views reconcile.
 *
 * - Excludes Transfers (`isTransfer === true`)
 * - Includes archived Accounts and archived categories in historical totals
 * - Attributes Category Splits to each split's category and the parent Account
 */
export function loadDemoMonthlyCashflow(
  state: DemoState,
  startMonth: string,
  endMonth: string,
): DemoMonthlyCashflow {
  const startDate = `${startMonth}-01`;
  const endDate = `${endMonth}-31`;

  const groupKindById = new Map(state.categoryGroups.map((g) => [g.id, g.kind]));
  const categoryGroupById = new Map(state.categories.map((c) => [c.id, c.groupId]));

  const byMonth = new Map<string, MonthlyCashflowTotals>();
  const expenseByCategoryMonth = new Map<string, Map<string, number>>();
  const incomeByCategoryMonth = new Map<string, Map<string, number>>();
  const cashflowByAccountMonth = new Map<
    string,
    Map<string, { incomeCents: number; spentCents: number }>
  >();

  function getOrCreateMonth(month: string): MonthlyCashflowTotals {
    let totals = byMonth.get(month);
    if (!totals) {
      totals = emptyMonthTotals(month);
      byMonth.set(month, totals);
    }
    return totals;
  }

  function addNested(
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

  function addAccountMonth(
    accountId: string,
    month: string,
    incomeDelta: number,
    spentDelta: number,
  ): void {
    let monthMap = cashflowByAccountMonth.get(accountId);
    if (!monthMap) {
      monthMap = new Map();
      cashflowByAccountMonth.set(accountId, monthMap);
    }
    const existing = monthMap.get(month);
    if (existing) {
      existing.incomeCents += incomeDelta;
      existing.spentCents += spentDelta;
    } else {
      monthMap.set(month, { incomeCents: incomeDelta, spentCents: spentDelta });
    }
  }

  function attributeCategorized(
    accountId: string,
    categoryId: string,
    month: string,
    netCents: number,
  ): void {
    const groupId = categoryGroupById.get(categoryId);
    const kind = (groupId ? groupKindById.get(groupId) : undefined) ?? 'expense';
    const totals = getOrCreateMonth(month);

    if (kind === 'income') {
      totals.incomeCents += netCents;
      addNested(incomeByCategoryMonth, categoryId, month, netCents);
      addAccountMonth(accountId, month, netCents, 0);
    } else {
      const spentCents = -netCents;
      totals.spentCents += spentCents;
      addNested(expenseByCategoryMonth, categoryId, month, spentCents);
      addAccountMonth(accountId, month, 0, spentCents);
    }
  }

  for (const tx of state.transactions) {
    if (tx.isTransfer) continue;
    if (tx.date < startDate || tx.date > endDate) continue;
    const month = tx.date.slice(0, 7);

    if (tx.splits.length > 0) {
      for (const split of tx.splits) {
        attributeCategorized(tx.accountId, split.categoryId, month, split.amountCents);
      }
    } else if (tx.categoryId) {
      attributeCategorized(tx.accountId, tx.categoryId, month, tx.amountCents);
    } else {
      const totals = getOrCreateMonth(month);
      if (tx.amountCents > 0) {
        totals.uncategorizedIncomeCents += tx.amountCents;
        totals.incomeCents += tx.amountCents;
        addAccountMonth(tx.accountId, month, tx.amountCents, 0);
      } else if (tx.amountCents < 0) {
        const expenseCents = -tx.amountCents;
        totals.uncategorizedExpenseCents += expenseCents;
        totals.spentCents += expenseCents;
        addAccountMonth(tx.accountId, month, 0, expenseCents);
      }
    }
  }

  for (const totals of byMonth.values()) {
    totals.netCents = totals.incomeCents - totals.spentCents;
  }

  const defaultMonths = listMonthsInclusive(startMonth, endMonth);

  return {
    startMonth,
    endMonth,
    getMonthTotals(month: string): MonthlyCashflowTotals {
      return byMonth.get(month) ?? emptyMonthTotals(month);
    },
    getCategorySpentCents(categoryId: string, month: string): number {
      return expenseByCategoryMonth.get(categoryId)?.get(month) ?? 0;
    },
    getCategoryIncomeCents(categoryId: string, month: string): number {
      return incomeByCategoryMonth.get(categoryId)?.get(month) ?? 0;
    },
    listPositiveCategoryExpenses(months: readonly string[] = defaultMonths): CategoryExpenseSeries[] {
      const results: CategoryExpenseSeries[] = [];
      for (const [categoryId, monthMap] of expenseByCategoryMonth.entries()) {
        const monthlySeries = months.map((m) => ({
          month: m,
          spentCents: monthMap.get(m) ?? 0,
        }));
        const totalSpentCents = monthlySeries.reduce((acc, p) => acc + p.spentCents, 0);
        if (totalSpentCents <= 0) continue;
        results.push({ categoryId, totalSpentCents, monthlySeries });
      }
      return results;
    },
    listAccountCashflowSeries(months: readonly string[] = defaultMonths): AccountCashflowSeries[] {
      const results: AccountCashflowSeries[] = [];
      for (const [accountId, monthMap] of cashflowByAccountMonth.entries()) {
        const monthlySeries = months.map((m) => {
          const pt = monthMap.get(m);
          const incomeCents = pt?.incomeCents ?? 0;
          const spentCents = pt?.spentCents ?? 0;
          return {
            month: m,
            incomeCents,
            spentCents,
            netCents: incomeCents - spentCents,
          };
        });
        if (!monthlySeries.some((p) => p.incomeCents !== 0 || p.spentCents !== 0)) continue;
        const totalIncomeCents = monthlySeries.reduce((acc, p) => acc + p.incomeCents, 0);
        const totalSpentCents = monthlySeries.reduce((acc, p) => acc + p.spentCents, 0);
        results.push({
          accountId,
          totalIncomeCents,
          totalSpentCents,
          netSavingsCents: totalIncomeCents - totalSpentCents,
          monthlySeries,
        });
      }
      return results;
    },
  };
}
