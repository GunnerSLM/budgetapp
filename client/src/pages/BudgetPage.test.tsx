import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import {
  currentYearMonth,
  type MonthlyBudgetResponse,
  type Settings,
} from '@budgetapp/shared';
import { queryKeys } from '../hooks/useApi';
import { ToastProvider } from '../components/ToastProvider';
import { BudgetPage } from './BudgetPage';

const sampleSettings: Settings = {
  id: 1,
  currencyCode: 'USD',
  locale: 'en-US',
  theme: 'light',
};

function makeBudget(month: string): MonthlyBudgetResponse {
  return {
    month,
    summary: {
      totalIncomeCents: 500000,
      totalBudgetedCents: 100000,
      totalCarryoverCents: 5000,
      totalEffectiveBudgetCents: 105000,
      totalSpentCents: 62000,
      totalRemainingCents: 43000,
      uncategorizedExpenseCents: 0,
      uncategorizedIncomeCents: 0,
    },
    groups: [
      {
        id: 'grp-living',
        name: 'Living',
        kind: 'expense',
        sortOrder: 0,
        totalLimitCents: 100000,
        totalCarryoverCents: 5000,
        totalEffectiveLimitCents: 105000,
        totalSpentCents: 62000,
        totalRemainingCents: 43000,
        categories: [
          {
            id: 'cat-groceries',
            groupId: 'grp-living',
            name: 'Groceries',
            icon: null,
            color: '#3D7A5A',
            defaultMonthlyLimitCents: 60000,
            rolloverEnabled: true,
            rolloverStartMonth: '2026-01',
            sortOrder: 0,
            limitCents: 65000,
            isMonthOverride: true,
            carryoverCents: 5000,
            effectiveLimitCents: 70000,
            spentCents: 42000,
            remainingCents: 28000,
          },
          {
            id: 'cat-dining',
            groupId: 'grp-living',
            name: 'Dining Out',
            icon: null,
            color: '#C4513B',
            defaultMonthlyLimitCents: 35000,
            rolloverEnabled: false,
            rolloverStartMonth: null,
            sortOrder: 1,
            limitCents: 35000,
            isMonthOverride: false,
            carryoverCents: 0,
            effectiveLimitCents: 35000,
            spentCents: 20000,
            remainingCents: 15000,
          },
        ],
      },
      {
        id: 'grp-income',
        name: 'Income',
        kind: 'income',
        sortOrder: 1,
        totalLimitCents: 0,
        totalCarryoverCents: 0,
        totalEffectiveLimitCents: 0,
        totalSpentCents: 500000,
        totalRemainingCents: 0,
        categories: [
          {
            id: 'cat-salary',
            groupId: 'grp-income',
            name: 'Salary',
            icon: null,
            color: '#3D7A5A',
            defaultMonthlyLimitCents: 0,
            rolloverEnabled: false,
            rolloverStartMonth: null,
            sortOrder: 0,
            limitCents: 0,
            isMonthOverride: false,
            carryoverCents: 0,
            effectiveLimitCents: 0,
            spentCents: 500000,
            remainingCents: 0,
          },
        ],
      },
    ],
  };
}

function renderBudgetPage(initialEntry: string, budgetMonth?: string): string {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  qc.setQueryData(queryKeys.settings, sampleSettings);
  qc.setQueryData(queryKeys.categories.list(false), []);
  if (budgetMonth) {
    qc.setQueryData(queryKeys.budgets.month(budgetMonth), makeBudget(budgetMonth));
  }

  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <BudgetPage />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('BudgetPage month switcher contract', () => {
  it('renders MonthSwitcher controls for keyboard and button month navigation', () => {
    const html = renderBudgetPage('/budget?month=2026-06');

    expect(html).toContain('aria-label="Previous month"');
    expect(html).toContain('aria-label="Next month"');
  });
});

describe('BudgetPage cross-navigation drilldowns', () => {
  it('links each expense and income category row to Transactions filtered to that category and selected month', () => {
    const html = renderBudgetPage('/budget?month=2026-06', '2026-06');

    expect(html).toMatch(
      /<a\b[^>]*href="\/transactions\?month=2026-06&amp;categoryId=cat-groceries"[^>]*>Groceries<\/a>/,
    );
    expect(html).toMatch(
      /<a\b[^>]*href="\/transactions\?month=2026-06&amp;categoryId=cat-dining"[^>]*>Dining Out<\/a>/,
    );
    expect(html).toMatch(
      /<a\b[^>]*href="\/transactions\?month=2026-06&amp;categoryId=cat-salary"[^>]*>[\s\S]*?Salary[\s\S]*?<\/a>/,
    );
  });

  it('defaults drilldown month to the current month when ?month is missing or invalid', () => {
    const activeMonth = currentYearMonth();
    const html = renderBudgetPage('/budget?month=not-a-month', activeMonth);

    expect(html).toContain(
      `href="/transactions?month=${activeMonth}&amp;categoryId=cat-groceries"`,
    );
  });

  it('keeps reset custom limit, edit category, and inline limit buttons outside the drilldown link', () => {
    const html = renderBudgetPage('/budget?month=2026-06', '2026-06');

    const anchorMatches = html.match(/<a\b[^>]*>[\s\S]*?<\/a>/g) ?? [];
    expect(anchorMatches.length).toBeGreaterThanOrEqual(3);
    for (const anchor of anchorMatches) {
      expect(anchor).not.toContain('<button');
      expect(anchor).not.toContain('<input');
    }

    expect(html).toMatch(
      /<button\b[^>]*aria-label="Reset Groceries to default monthly limit"/,
    );
    expect(html).toMatch(/<button\b[^>]*aria-label="Edit Groceries category"/);
    expect(html).toMatch(
      /<button\b[^>]*title="Click to edit monthly limit"[^>]*>\$650\.00<\/button>/,
    );
  });
});
