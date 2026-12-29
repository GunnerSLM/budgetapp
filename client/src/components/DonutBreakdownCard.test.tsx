import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import type { DonutBreakdownItem } from '../lib/donutChart';
import { DonutBreakdownCard } from './DonutBreakdownCard';

function renderCard(props: React.ComponentProps<typeof DonutBreakdownCard>): string {
  return renderToStaticMarkup(
    <MemoryRouter>
      <DonutBreakdownCard {...props} />
    </MemoryRouter>,
  );
}

describe('DonutBreakdownCard', () => {
  it('renders a muted empty-state placeholder when there are no positive slices', () => {
    const html = renderCard({
      title: 'Spending Breakdown',
      centerLabel: 'Total Spent',
      totalCents: 0,
      items: [],
      currency: 'USD',
      locale: 'en-US',
      emptyMessage: 'No expenses recorded for this month.',
    });

    expect(html).toContain('Spending Breakdown');
    expect(html).toContain('No expenses recorded for this month.');
    expect(html).not.toContain('/transactions');
  });

  it('renders center total, all companion list items past top 7, selected View transactions link, and footnote', () => {
    const items: DonutBreakdownItem[] = Array.from({ length: 9 }, (_, i) => ({
      key: `cat-${i + 1}`,
      label: `Category ${i + 1}`,
      sublabel: 'Living',
      color: '#4E8565',
      amountCents: (10 - i) * 1000,
      sharePct: 11.1,
      drilldownHref: `/transactions?month=2026-06&categoryId=cat-${i + 1}`,
    }));

    const html = renderCard({
      title: 'Spending Breakdown',
      centerLabel: 'Total Spent',
      totalCents: 54000,
      items,
      currency: 'USD',
      locale: 'en-US',
      emptyMessage: 'No expenses recorded for this month.',
      selectedKey: 'cat-1',
      footnote: 'Net refunds of $40.00 in other categories reduce net Total Spent.',
    });

    expect(html).toContain('Total Spent');
    expect(html).toContain('$540.00');
    // All 9 items are present in the companion list (even though ring groups top 7 + Other)
    expect(html).toContain('Category 1');
    expect(html).toContain('Category 8');
    expect(html).toContain('Category 9');
    // Selected item exposes drill-down link
    expect(html).toContain('View transactions');
    expect(html).toContain('href="/transactions?month=2026-06&amp;categoryId=cat-1"');
    // Footnote rendered
    expect(html).toContain('Net refunds of $40.00 in other categories reduce net Total Spent.');
  });

  it('still renders positive slices when net refunds make net totalCents <= 0', () => {
    const html = renderCard({
      title: 'Spending Breakdown',
      centerLabel: 'Total Spent',
      totalCents: -5000,
      items: [
        {
          key: 'cat-groc',
          label: 'Groceries',
          sublabel: 'Food',
          color: '#4E8565',
          amountCents: 10000,
          sharePct: 100,
          drilldownHref: '/transactions?month=2026-06&categoryId=cat-groc',
        },
      ],
      currency: 'USD',
      locale: 'en-US',
      emptyMessage: 'No expenses recorded for this month.',
      footnote: 'Net refunds of $150.00 in other categories reduce net Total Spent.',
    });

    expect(html).not.toContain('No expenses recorded for this month.');
    expect(html).toContain('Groceries');
    expect(html).toContain('-$50.00');
    expect(html).toContain('Net refunds of $150.00 in other categories reduce net Total Spent.');
  });
});
