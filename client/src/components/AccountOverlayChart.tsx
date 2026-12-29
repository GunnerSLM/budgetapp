import { useId, useMemo } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  formatCents,
  type TrendsAccountCashflowItem,
  type TrendsMonthlyPoint,
} from '@budgetapp/shared';
import { Button } from './ui';
import {
  buildAccountOverlayChartData,
  buildAccountOverlayTooltipData,
  formatAccountSeriesLabel,
  formatCompactAxis,
  getVisibleOverlayAccounts,
  type AccountOverlayChartRow,
  type AccountOverlayMetric,
  type TrendsChartLayout,
} from '../lib/trendsChart';

interface AccountOverlayChartProps {
  accounts: readonly TrendsAccountCashflowItem[];
  months: ReadonlyArray<Pick<TrendsMonthlyPoint, 'month'>>;
  metric: AccountOverlayMetric;
  onChangeMetric: (metric: AccountOverlayMetric) => void;
  hiddenAccountIds: ReadonlySet<string>;
  onToggleAccount: (accountId: string) => void;
  onShowAll: () => void;
  currency: string;
  locale: string;
  windowMonths: 6 | 12;
  spansMultipleYears: boolean;
  chartLayout: TrendsChartLayout;
}

const METRIC_OPTIONS: ReadonlyArray<{
  id: AccountOverlayMetric;
  label: string;
  emptyTitle: string;
  emptyDescription: (months: 6 | 12) => string;
}> = [
  {
    id: 'income',
    label: 'Income',
    emptyTitle: 'No income recorded',
    emptyDescription: (m) =>
      `No income transactions were recorded across your Accounts in the selected ${m}-month window.`,
  },
  {
    id: 'expenses',
    label: 'Expenses',
    emptyTitle: 'No expenses recorded',
    emptyDescription: (m) =>
      `No expense transactions were recorded across your Accounts in the selected ${m}-month window.`,
  },
  {
    id: 'net',
    label: 'Net',
    emptyTitle: 'No cashflow recorded',
    emptyDescription: (m) =>
      `No net cashflow activity was recorded across your Accounts in the selected ${m}-month window.`,
  },
];

export function AccountOverlayChart({
  accounts,
  months,
  metric,
  onChangeMetric,
  hiddenAccountIds,
  onToggleAccount,
  onShowAll,
  currency,
  locale,
  windowMonths,
  spansMultipleYears,
  chartLayout,
}: AccountOverlayChartProps) {
  const gradientPrefix = useId();
  const metricMeta = METRIC_OPTIONS.find((m) => m.id === metric) ?? METRIC_OPTIONS[0];
  const showSign = metric === 'net';

  const visibleAccounts = useMemo(
    () => getVisibleOverlayAccounts(accounts, hiddenAccountIds),
    [accounts, hiddenAccountIds],
  );

  const gradientIdByAccountId = useMemo(
    () => new Map(accounts.map((acc, idx) => [acc.accountId, `${gradientPrefix}-${idx}`])),
    [accounts, gradientPrefix],
  );

  const chartData = useMemo(
    () => buildAccountOverlayChartData(months, visibleAccounts, metric, locale, spansMultipleYears),
    [months, visibleAccounts, metric, locale, spansMultipleYears],
  );

  const hasHiddenAccounts = visibleAccounts.length < accounts.length;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div
          className="inline-flex rounded-xl border border-border-soft bg-surface-subtle/60 p-1"
          role="group"
          aria-label="Overlay metric"
        >
          {METRIC_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              aria-pressed={metric === opt.id}
              onClick={() => onChangeMetric(opt.id)}
              className={`min-h-[44px] sm:min-h-0 rounded-lg px-3 py-2 sm:py-1 text-xs font-medium transition-colors cursor-pointer ${
                metric === opt.id
                  ? 'bg-surface text-ink shadow-xs'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {accounts.length > 0 && (
          <div
            className="flex flex-wrap items-center gap-2"
            role="group"
            aria-label="Toggle Account series"
          >
            {accounts.map((acc) => {
              const isHidden = hiddenAccountIds.has(acc.accountId);
              const label = formatAccountSeriesLabel(acc.accountName, acc.isArchived);
              return (
                <button
                  key={acc.accountId}
                  type="button"
                  aria-pressed={!isHidden}
                  onClick={() => onToggleAccount(acc.accountId)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-2 sm:py-1 min-h-[44px] sm:min-h-0 text-xs font-medium transition-colors cursor-pointer ${
                    isHidden
                      ? 'border-border-soft/60 bg-surface-subtle/50 text-ink-muted opacity-55 line-through hover:opacity-80'
                      : 'border-border-soft bg-surface text-ink hover:bg-surface-subtle'
                  }`}
                >
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: acc.color }}
                  />
                  <span>{label}</span>
                </button>
              );
            })}

            {hasHiddenAccounts && (
              <button
                type="button"
                onClick={onShowAll}
                className="inline-flex items-center rounded-full px-3 py-2 sm:py-1 min-h-[44px] sm:min-h-0 text-xs font-medium text-sage hover:bg-sage-soft transition-colors cursor-pointer"
              >
                Show all
              </button>
            )}
          </div>
        )}
      </div>

      {accounts.length === 0 ? (
        <div className="flex h-[240px] sm:h-[280px] flex-col items-center justify-center rounded-xl border border-dashed border-border-soft bg-surface-subtle/40 px-4 text-center">
          <h3 className="text-sm font-semibold text-ink">{metricMeta.emptyTitle}</h3>
          <p className="mt-1 max-w-sm text-xs text-ink-muted">
            {metricMeta.emptyDescription(windowMonths)}
          </p>
        </div>
      ) : visibleAccounts.length === 0 ? (
        <div className="flex h-[240px] sm:h-[280px] flex-col items-center justify-center rounded-xl border border-dashed border-border-soft bg-surface-subtle/40 px-4 text-center">
          <h3 className="text-sm font-semibold text-ink">All Accounts hidden</h3>
          <p className="mt-1 max-w-sm text-xs text-ink-muted">
            Select one or more Accounts in the legend above to compare monthly{' '}
            {metricMeta.label.toLowerCase()}.
          </p>
          <div className="mt-4">
            <Button variant="secondary" onClick={onShowAll}>
              Show all
            </Button>
          </div>
        </div>
      ) : (
        <div className="h-[240px] sm:h-[280px] w-full min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chartData} margin={chartLayout.cartesianMargin}>
              <defs>
                {accounts.map((acc) => {
                  const id = gradientIdByAccountId.get(acc.accountId);
                  if (!id) return null;
                  return (
                    <linearGradient
                      key={acc.accountId}
                      id={id}
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="1"
                    >
                      <stop offset="5%" stopColor={acc.color} stopOpacity={0.24} />
                      <stop offset="95%" stopColor={acc.color} stopOpacity={0.02} />
                    </linearGradient>
                  );
                })}
              </defs>
              <CartesianGrid
                stroke="var(--border-soft)"
                strokeDasharray="3 3"
                vertical={false}
              />
              {metric === 'net' && (
                <ReferenceLine y={0} stroke="var(--border-soft)" strokeWidth={1.5} />
              )}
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
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const pt = payload[0].payload as AccountOverlayChartRow;
                  const tooltip = buildAccountOverlayTooltipData(visibleAccounts, pt.month, metric);
                  return (
                    <div className="rounded-xl border border-border-soft bg-surface px-3.5 py-2.5 text-xs shadow-lg">
                      <div className="font-semibold text-ink mb-1.5">{pt.label}</div>
                      <div className="space-y-1 tabular-nums">
                        {tooltip.rows.map((row) => (
                          <div
                            key={row.accountId}
                            className="flex items-center justify-between gap-5"
                          >
                            <span className="inline-flex items-center gap-1.5 text-ink-muted">
                              <span
                                className="h-2 w-2 shrink-0 rounded-full"
                                style={{ backgroundColor: row.color }}
                              />
                              {row.label}
                            </span>
                            <span className="font-medium text-ink">
                              {formatCents(row.amountCents, currency, locale, { showSign })}
                            </span>
                          </div>
                        ))}
                        <div className="flex items-center justify-between gap-5 border-t border-border-soft pt-1">
                          <span className="text-ink-muted font-medium">Total</span>
                          <span
                            className={`font-semibold ${
                              metric === 'expenses' || (metric === 'net' && tooltip.totalCents < 0)
                                ? 'text-terracotta'
                                : 'text-sage'
                            }`}
                          >
                            {formatCents(tooltip.totalCents, currency, locale, { showSign })}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                }}
              />
              {visibleAccounts.map((acc) => {
                const gradientId = gradientIdByAccountId.get(acc.accountId);
                return (
                  <Area
                    key={acc.accountId}
                    type="monotone"
                    dataKey={acc.accountId}
                    name={formatAccountSeriesLabel(acc.accountName, acc.isArchived)}
                    stroke={acc.color}
                    strokeWidth={2}
                    fill={gradientId ? `url(#${gradientId})` : 'none'}
                    dot={{
                      r: 3,
                      fill: 'var(--bg-surface)',
                      stroke: acc.color,
                      strokeWidth: 2,
                    }}
                    activeDot={{ r: 5 }}
                  />
                );
              })}
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </>
  );
}
