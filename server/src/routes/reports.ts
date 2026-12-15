import { Hono } from 'hono';
import { and, desc, eq, gte, lte, sql } from 'drizzle-orm';
import {
  currentYearMonth,
  yearMonthSchema,
  type OverviewResponse,
} from '@budgetapp/shared';
import type { AppDatabase } from '../db/index.js';
import { transactions } from '../db/schema.js';
import type { AppEnv } from '../middleware/auth.js';
import { computeMonthlyBudget } from '../services/budgetService.js';
import { computeTrends } from '../services/trendsService.js';
import { listUpcomingRecurring } from '../services/recurringService.js';
import { uncategorizedTransactionCondition } from '../services/transactionQueries.js';
import { hydrateTransactions } from './transactions.js';

export function createReportsRoutes(db: AppDatabase) {
  const app = new Hono<AppEnv>();

  app.get('/overview', (c) => {
    const memberId = c.get('member').id;
    const month = c.req.query('month') ?? currentYearMonth();
    if (!yearMonthSchema.safeParse(month).success) {
      return c.json({ error: 'Invalid month format. Expected YYYY-MM.' }, 400);
    }

    const budget = computeMonthlyBudget(db, memberId, month);

    const uncatCountRow = db
      .select({ count: sql<number>`COUNT(*)` })
      .from(transactions)
      .where(
        and(
          eq(transactions.memberId, memberId),
          uncategorizedTransactionCondition(),
          gte(transactions.date, `${month}-01`),
          lte(transactions.date, `${month}-31`),
        ),
      )
      .get();

    const recentRows = db
      .select()
      .from(transactions)
      .where(
        and(
          eq(transactions.memberId, memberId),
          gte(transactions.date, `${month}-01`),
          lte(transactions.date, `${month}-31`),
        ),
      )
      .orderBy(desc(transactions.date), desc(transactions.createdAt))
      .limit(8)
      .all();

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
        uncategorizedCount: Number(uncatCountRow?.count ?? 0),
      },
      budgetSnapshot,
      recentTransactions: hydrateTransactions(db, memberId, recentRows),
      upcomingRecurring: listUpcomingRecurring(db, memberId, month),
    };

    return c.json(response);
  });

  app.get('/trends', (c) => {
    const memberId = c.get('member').id;
    const monthsParam = c.req.query('months') ?? '6';
    if (monthsParam !== '6' && monthsParam !== '12') {
      return c.json({ error: 'Invalid months parameter. Expected 6 or 12.' }, 400);
    }
    const months = Number(monthsParam) as 6 | 12;

    const endMonth = c.req.query('endMonth') ?? currentYearMonth();
    if (!yearMonthSchema.safeParse(endMonth).success) {
      return c.json({ error: 'Invalid endMonth format. Expected YYYY-MM.' }, 400);
    }

    return c.json(computeTrends(db, memberId, months, endMonth));
  });

  return app;
}
