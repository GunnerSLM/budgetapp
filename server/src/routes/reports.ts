import { Hono } from 'hono';
import {
  currentYearMonth,
  yearMonthSchema,
  type OverviewResponse,
} from '@budgetapp/shared';
import type { AppEnv } from '../middleware/auth.js';
import { computeMonthlyBudget } from '../services/budgetService.js';
import {
  countUncategorizedTransactionsForMonth,
  listTransactions,
} from '../services/ledgerService.js';
import { computeTrends } from '../services/trendsService.js';
import { listUpcoming } from '../services/recurringService.js';

export function createReportsRoutes() {
  const app = new Hono<AppEnv>();

  app.get('/overview', (c) => {
    const ws = c.get('workspace');
    const month = c.req.query('month') ?? currentYearMonth();
    if (!yearMonthSchema.safeParse(month).success) {
      return c.json({ error: 'Invalid month format. Expected YYYY-MM.' }, 400);
    }

    const budget = computeMonthlyBudget(ws, month);

    const uncategorizedCount = countUncategorizedTransactionsForMonth(ws, month);
    const { transactions: recentTransactions } = listTransactions(ws, { month, limit: 8 });

    // Build budget snapshot: expense categories with activity or limits, prioritized by attention needed
    const expenseCategories = budget.groups
      .filter((g) => g.kind === 'expense')
      .flatMap((g) => g.categories)
      .filter((cat) => cat.spentCents > 0 || cat.effectiveLimitCents > 0);

    const budgetSnapshot = [...expenseCategories]
      .sort((a, b) => {
        const aRatio =
          a.effectiveLimitCents > 0
            ? a.spentCents / a.effectiveLimitCents
            : a.spentCents > 0
              ? 2
              : 0;
        const bRatio =
          b.effectiveLimitCents > 0
            ? b.spentCents / b.effectiveLimitCents
            : b.spentCents > 0
              ? 2
              : 0;
        if (bRatio !== aRatio) return bRatio - aRatio;
        return b.spentCents - a.spentCents;
      })
      .slice(0, 6);

    const response: OverviewResponse = {
      month,
      summary: {
        incomeCents: budget.summary.totalIncomeCents,
        spentCents: budget.summary.totalSpentCents,
        budgetedCents: budget.summary.totalBudgetedCents,
        effectiveBudgetCents: budget.summary.totalEffectiveBudgetCents,
        remainingBudgetCents: budget.summary.totalRemainingCents,
        netCashflowCents: budget.summary.totalIncomeCents - budget.summary.totalSpentCents,
        uncategorizedCount,
      },
      budgetSnapshot,
      recentTransactions,
      upcomingRecurring: listUpcoming(ws, month),
    };

    return c.json(response);
  });

  app.get('/trends', (c) => {
    const ws = c.get('workspace');
    const monthsParam = c.req.query('months') ?? '6';
    if (monthsParam !== '6' && monthsParam !== '12') {
      return c.json({ error: 'Invalid months parameter. Expected 6 or 12.' }, 400);
    }
    const months = Number(monthsParam) as 6 | 12;

    const endMonth = c.req.query('endMonth') ?? currentYearMonth();
    if (!yearMonthSchema.safeParse(endMonth).success) {
      return c.json({ error: 'Invalid endMonth format. Expected YYYY-MM.' }, 400);
    }

    return c.json(computeTrends(ws, months, endMonth));
  });

  return app;
}
