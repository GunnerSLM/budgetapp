import { useMemo, useState } from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  formatCents,
  type TrendsMonthlyPoint,
  type TrendsResponse,
} from '@budgetapp/shared';
import { Card } from './ui';
import { AccountOverlayChart } from './AccountOverlayChart';
import {
  buildTrendsCashflowViewModel,
  formatCompactAxis,
  type AccountOverlayMetric,
  type TrendsCardView,
  type TrendsChartLayout,
} from '../lib/trendsChart';

interface TrendsCashflowCardProps {
  trends: TrendsResponse;
  view: TrendsCardView;
  accountId: string | null;
  onChangeView: (view: TrendsCardView) => void;
  onChangeAccountId: (accountId: string | null) => void;
  currency: string;
  locale: string;
  windowMonths: 6 | 12;
  chartLayout: TrendsChartLayout;
  initialHiddenAccountIds?: ReadonlySet<string>;
}

function metricToView(metric: AccountOverlayMetric): TrendsCardView {
  switch (metric) {
    case 'income':
      return 'income-by-account';
    case 'expenses':
      return 'expenses-by-account';
    case 'net':
      return 'net-by-account';
  }
}

export function TrendsCashflowCard({
  trends,
  view,
  accountId,
  onChangeView,
  onChangeAccountId,
  currency,
  locale,
  windowMonths,
  chartLayout,
  initialHiddenAccountIds,
}: TrendsCashflowCardProps) {
  const [hiddenAccountIds, setHiddenAccountIds] = useState<Set<string>>(
    () => new Set(initialHiddenAccountIds),
  );

  const viewModel = useMemo(
    () =>
      buildTrendsCashflowViewModel({
        trends,
        view,
        accountId,
        hiddenAccountIds,
        locale,
      }),
    [trends, view, accountId, hiddenAccountIds, locale],
  );

  const handleToggleAccount = (id: string) => {
    setHiddenAccountIds(() => {
      const next = new Set(
        viewModel.mode === 'overlay' ? viewModel.hiddenAccountIds : hiddenAccountIds,
      );
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleShowAll = () => {
    setHiddenAccountIds(new Set());
  };

  const handleChangeMetric = (metric: AccountOverlayMetric) => {
    onChangeView(metricToView(metric));
  };

  return (
    <Card className="p-4 sm:p-6 overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div>
          <h2 className="text-sm font-semibold text-ink">Monthly Cashflow</h2>
          <p className="text-xs text-ink-muted mt-0.5">{viewModel.subtitle}</p>
        </div>
        <div
          className="inline-flex w-full sm:w-auto rounded-xl border border-border-soft bg-surface p-1"
          role="group"
          aria-label="Chart view"
        >
          {(
            [
              {
                id: 'cashflow',
                label: 'Cashflow',
                isActive: viewModel.mode === 'cashflow',
                onSelect: () => onChangeView('cashflow'),
              },
              {
                id: 'by-account',
                label: 'By Account',
                isActive: viewModel.mode === 'overlay',
                onSelect: () =>
                  onChangeView(viewModel.mode === 'overlay' ? view : 'income-by-account'),
              },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              aria-pressed={tab.isActive}
              onClick={tab.onSelect}
              className={`flex-1 sm:flex-initial min-h-[44px] sm:min-h-0 rounded-lg px-3 py-2 sm:py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                tab.isActive
                  ? 'bg-sage text-white'
                  : 'text-ink-muted hover:text-ink hover:bg-surface-subtle'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {viewModel.mode === 'cashflow' ? (
        <>
          {viewModel.accounts.length > 0 && (
            <div
              className="flex flex-wrap items-center gap-2 mb-4"
              role="group"
              aria-label="Filter cashflow by Account"
            >
              <button
                type="button"
                aria-pressed={viewModel.selectedAccount === null}
                onClick={() => onChangeAccountId(null)}
                className={`inline-flex items-center rounded-full border px-3 py-2 sm:py-1 min-h-[44px] sm:min-h-0 text-xs font-medium transition-colors cursor-pointer ${
                  viewModel.selectedAccount === null
                    ? 'border-sage bg-sage text-white'
                    : 'border-border-soft bg-surface text-ink-muted hover:text-ink hover:bg-surface-subtle'
                }`}
              >
                All Accounts
              </button>
              {viewModel.accounts.map((acc) => {
                const isSelected = viewModel.selectedAccount?.accountId === acc.accountId;
                return (
                  <button
                    key={acc.accountId}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => onChangeAccountId(acc.accountId)}
                    className={`inline-flex items-center rounded-full border px-3 py-2 sm:py-1 min-h-[44px] sm:min-h-0 text-xs font-medium transition-colors cursor-pointer ${
                      isSelected
                        ? 'border-sage bg-sage text-white'
                        : 'border-border-soft bg-surface text-ink-muted hover:text-ink hover:bg-surface-subtle'
                    }`}
                  >
                    {acc.label}
                  </button>
                );
              })}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs text-ink-muted mb-4">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-sage" />
                Income
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-terracotta" />
                Expenses
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-0.5 w-3 rounded-full bg-ink" />
                Net
              </span>
            </div>

            {viewModel.selectedAccount && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
                <span>
                  Income{' '}
                  <span className="font-medium text-sage">
                    {formatCents(viewModel.selectedAccount.totalIncomeCents, currency, locale)}
                  </span>
                </span>
                <span>
                  Expenses{' '}
                  <span className="font-medium text-terracotta">
                    {formatCents(viewModel.selectedAccount.totalSpentCents, currency, locale)}
                  </span>
                </span>
                <span>
                  Net{' '}
                  <span
                    className={`font-semibold ${
                      viewModel.selectedAccount.netSavingsCents < 0
                        ? 'text-terracotta'
                        : 'text-ink'
                    }`}
                  >
                    {formatCents(viewModel.selectedAccount.netSavingsCents, currency, locale, {
                      showSign: true,
                    })}
                  </span>
                </span>
              </div>
            )}
          </div>

          <div className="h-[240px] sm:h-[280px] w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart
                data={viewModel.chartData}
                margin={chartLayout.cartesianMargin}
              >
                <CartesianGrid
                  stroke="var(--border-soft)"
                  strokeDasharray="3 3"
                  vertical={false}
                />
                <XAxis
                  dataKey="label"
                  axisLine={false}
                  tickLine={false}
                  interval="preserveStartEnd"
                  minTickGap={chartLayout.xAxisMinTickGap}
                  tick={{ fill: 'var(--text-muted)', fontSize: chartLayout.tickFontSize }}
                  dy={6}
                />
                <YAxis
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: 'var(--text-muted)', fontSize: chartLayout.tickFontSize }}
                  tickFormatter={(v) => formatCompactAxis(Number(v), currency, locale)}
                  width={chartLayout.yAxisWidth}
                />
                <Tooltip
                  cursor={{ fill: 'var(--bg-surface-subtle)', opacity: 0.55 }}
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const pt = payload[0].payload as TrendsMonthlyPoint & { label: string };
                    return (
                      <div className="rounded-xl border border-border-soft bg-surface px-3.5 py-2.5 text-xs shadow-lg">
                        <div className="font-semibold text-ink mb-1.5">{pt.label}</div>
                        <div className="space-y-1 tabular-nums">
                          <div className="flex items-center justify-between gap-5">
                            <span className="text-ink-muted">Income</span>
                            <span className="font-medium text-sage">
                              {formatCents(pt.incomeCents, currency, locale)}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-5">
                            <span className="text-ink-muted">Expenses</span>
                            <span className="font-medium text-terracotta">
                              {formatCents(pt.spentCents, currency, locale)}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-5 border-t border-border-soft pt-1">
                            <span className="text-ink-muted">Net</span>
                            <span
                              className={`font-semibold ${
                                pt.netCents < 0 ? 'text-terracotta' : 'text-ink'
                              }`}
                            >
                              {formatCents(pt.netCents, currency, locale, { showSign: true })}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  }}
                />
                <Bar
                  dataKey="incomeCents"
                  name="Income"
                  fill="var(--accent-sage)"
                  radius={[6, 6, 0, 0]}
                  maxBarSize={chartLayout.maxBarSize}
                />
                <Bar
                  dataKey="spentCents"
                  name="Expenses"
                  fill="var(--accent-terracotta)"
                  radius={[6, 6, 0, 0]}
                  maxBarSize={chartLayout.maxBarSize}
                />
                <Line
                  type="monotone"
                  dataKey="netCents"
                  name="Net"
                  stroke="var(--text-ink)"
                  strokeWidth={2}
                  dot={{
                    r: 3,
                    fill: 'var(--bg-surface)',
                    stroke: 'var(--text-ink)',
                    strokeWidth: 2,
                  }}
                  activeDot={{ r: 5 }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </>
      ) : (
        <AccountOverlayChart
          overlay={viewModel}
          onChangeMetric={handleChangeMetric}
          onToggleAccount={handleToggleAccount}
          onShowAll={handleShowAll}
          currency={currency}
          locale={locale}
          windowMonths={windowMonths}
          chartLayout={chartLayout}
        />
      )}
    </Card>
  );
}
