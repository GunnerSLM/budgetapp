import { useId, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Plus, TrendingUp, Upload } from 'lucide-react';
import { formatCents, type TrendsCategoryBreakdownItem } from '@budgetapp/shared';
import { useSettings, useTrends } from '../hooks/useApi';
import { useIsCompactViewport } from '../hooks/useIsCompactViewport';
import { Badge, Button, Card, QueryErrorState } from '../components/ui';
import { DonutBreakdownCard } from '../components/DonutBreakdownCard';
import { PageSkeleton } from '../components/Skeletons';
import { TrendsCashflowCard } from '../components/TrendsCashflowCard';
import {
  UNCATEGORIZED_SLICE_KEY,
  formatNetRefundFootnote,
  type DonutBreakdownItem,
} from '../lib/donutChart';
import { buildTransactionsHref } from '../lib/transactionFilters';
import {
  formatCompactAxis,
  formatShortMonth,
  getTrendsChartLayout,
  parseTrendsUrlState,
  updateTrendsUrlParams,
  type TrendsCardView,
} from '../lib/trendsChart';

export function TrendsPage({ onOpenQuickAdd }: { onOpenQuickAdd: () => void }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const { windowMonths, view: cardView, accountId } = parseTrendsUrlState(searchParams);

  const setWindowMonths = (m: 6 | 12) => {
    setSearchParams((prev) => updateTrendsUrlParams(prev, { windowMonths: m }));
  };
  const setCardView = (view: TrendsCardView) => {
    setSearchParams((prev) => updateTrendsUrlParams(prev, { view }));
  };
  const setSelectedAccountId = (nextAccountId: string | null) => {
    setSearchParams((prev) => updateTrendsUrlParams(prev, { accountId: nextAccountId }));
  };

  const { data: trends, isLoading, isError, error, refetch } = useTrends(windowMonths);
  const { data: settings } = useSettings();

  const currency = settings?.currencyCode ?? 'USD';
  const locale = settings?.locale ?? 'en-US';

  const [selectedCategoryKey, setSelectedCategoryKey] = useState<string | null>(null);
  const gradientId = useId();
  const isCompact = useIsCompactViewport();
  const chartLayout = useMemo(
    () => getTrendsChartLayout({ isCompact, windowMonths }),
    [isCompact, windowMonths],
  );

  const categoryBreakdown = useMemo(
    () => trends?.categoryBreakdown ?? [],
    [trends?.categoryBreakdown],
  );

  const selectedCategory: TrendsCategoryBreakdownItem | null = useMemo(() => {
    if (categoryBreakdown.length === 0) return null;
    if (!selectedCategoryKey) return categoryBreakdown[0];
    return (
      categoryBreakdown.find(
        (c) => (c.categoryId ?? UNCATEGORIZED_SLICE_KEY) === selectedCategoryKey,
      ) ?? categoryBreakdown[0]
    );
  }, [categoryBreakdown, selectedCategoryKey]);

  const spansMultipleYears = useMemo(() => {
    if (!trends) return false;
    return trends.startMonth.slice(0, 4) !== trends.endMonth.slice(0, 4);
  }, [trends]);

  const trendsDonutItems = useMemo<DonutBreakdownItem[]>(() => {
    if (!trends) return [];
    return categoryBreakdown.map((item) => ({
      key: item.categoryId ?? UNCATEGORIZED_SLICE_KEY,
      label: item.categoryName,
      sublabel: `${item.groupName} · ${formatCents(item.avgMonthlySpentCents, currency, locale)}/mo`,
      color: item.color,
      amountCents: item.totalSpentCents,
      sharePct: item.sharePct,
      drilldownHref: buildTransactionsHref({
        categoryId: item.categoryId,
        startMonth: trends.startMonth,
        endMonth: trends.endMonth,
      }),
    }));
  }, [trends, categoryBreakdown, currency, locale]);

  const trendsDonutFootnote = useMemo(
    () =>
      trends
        ? formatNetRefundFootnote(trendsDonutItems, trends.summary.totalSpentCents, currency, locale)
        : undefined,
    [trends, trendsDonutItems, currency, locale],
  );

  const categoryTrendData = useMemo(() => {
    if (!selectedCategory) return [];
    return selectedCategory.monthlySeries.map((p) => ({
      ...p,
      label: formatShortMonth(p.month, locale, spansMultipleYears),
    }));
  }, [selectedCategory, locale, spansMultipleYears]);

  const hasActivity =
    trends &&
    (trends.summary.totalIncomeCents !== 0 ||
      trends.summary.totalSpentCents !== 0 ||
      trends.cashflowByAccount.length > 0 ||
      trends.monthlyCashflow.some((p) => p.incomeCents !== 0 || p.spentCents !== 0));
  const topCategory = categoryBreakdown[0] ?? null;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Trends</h1>
          <p className="text-sm text-ink-muted mt-0.5">
            {trends
              ? `${formatShortMonth(trends.startMonth, locale, true)} – ${formatShortMonth(trends.endMonth, locale, true)} cashflow & category breakdown`
              : 'Multi-month cashflow and category spending patterns.'}
          </p>
        </div>

        <div
          className="inline-flex w-full sm:w-auto rounded-xl border border-border-soft bg-surface p-1"
          role="group"
          aria-label="Time window"
        >
          {([6, 12] as const).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={windowMonths === m}
              onClick={() => setWindowMonths(m)}
              className={`flex-1 sm:flex-initial min-h-[44px] sm:min-h-0 rounded-lg px-3.5 py-2 sm:py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                windowMonths === m
                  ? 'bg-sage text-white'
                  : 'text-ink-muted hover:text-ink hover:bg-surface-subtle'
              }`}
            >
              {m} Months
            </button>
          ))}
        </div>
      </div>

      {isError ? (
        <QueryErrorState
          title="Could not load trends"
          error={error}
          onRetry={() => refetch()}
        />
      ) : isLoading || !trends ? (
        <PageSkeleton cards={4} rows={4} />
      ) : !hasActivity ? (
        <Card className="p-10 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-sage-soft text-sage mb-3">
            <TrendingUp className="h-6 w-6" />
          </div>
          <h2 className="text-base font-semibold text-ink">No trend data yet</h2>
          <p className="text-sm text-ink-muted mt-1 max-w-md mx-auto">
            Add income and expense transactions—or import a bank statement—to see your{' '}
            {windowMonths}-month cashflow and category spending charts.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
            <Button onClick={onOpenQuickAdd}>
              <Plus className="h-4 w-4" />
              Add Transaction
            </Button>
            <Link to="/transactions">
              <Button variant="secondary">
                <Upload className="h-4 w-4" />
                Import CSV / OFX
              </Button>
            </Link>
          </div>
        </Card>
      ) : (
        <>
          {/* Summary KPI Strip */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-4">
            <Card className="p-4 sm:p-5 min-w-0">
              <div className="text-xs font-medium text-ink-muted">Total Income</div>
              <div className="mt-1.5 text-2xl font-semibold tabular-nums text-sage">
                {formatCents(trends.summary.totalIncomeCents, currency, locale)}
              </div>
              <div className="mt-1 text-xs text-ink-muted tabular-nums">
                {formatCents(trends.summary.avgMonthlyIncomeCents, currency, locale)} / mo avg
              </div>
            </Card>

            <Card className="p-4 sm:p-5 min-w-0">
              <div className="text-xs font-medium text-ink-muted">Total Spent</div>
              <div className="mt-1.5 text-2xl font-semibold tabular-nums text-ink">
                {formatCents(trends.summary.totalSpentCents, currency, locale)}
              </div>
              <div className="mt-1 text-xs text-ink-muted tabular-nums">
                {formatCents(trends.summary.avgMonthlySpentCents, currency, locale)} / mo avg
              </div>
            </Card>

            <Card className="p-4 sm:p-5 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-ink-muted">Net Saved</span>
                {trends.summary.savingsRatePct !== null && (
                  <Badge tone={trends.summary.savingsRatePct >= 0 ? 'sage' : 'terracotta'}>
                    {trends.summary.savingsRatePct >= 0 ? '+' : ''}
                    {trends.summary.savingsRatePct}%
                  </Badge>
                )}
              </div>
              <div
                className={`mt-1.5 text-2xl font-semibold tabular-nums ${
                  trends.summary.netSavingsCents < 0 ? 'text-terracotta' : 'text-sage'
                }`}
              >
                {formatCents(trends.summary.netSavingsCents, currency, locale, { showSign: true })}
              </div>
              <div className="mt-1 text-xs text-ink-muted">
                Across {windowMonths} months (transfers excluded)
              </div>
            </Card>

            <Card className="p-4 sm:p-5 min-w-0">
              <div className="text-xs font-medium text-ink-muted">Top Category</div>
              <div className="mt-1.5 text-lg font-semibold text-ink truncate">
                {topCategory ? topCategory.categoryName : '—'}
              </div>
              <div className="mt-1 text-xs text-ink-muted tabular-nums">
                {topCategory
                  ? `${formatCents(topCategory.totalSpentCents, currency, locale)} (${topCategory.sharePct}%)`
                  : 'No expenses recorded'}
              </div>
            </Card>
          </div>

          {/* Monthly Cashflow / By Account Overlay Card */}
          <TrendsCashflowCard
            trends={trends}
            view={cardView}
            accountId={accountId}
            onChangeView={setCardView}
            onChangeAccountId={setSelectedAccountId}
            currency={currency}
            locale={locale}
            windowMonths={windowMonths}
            chartLayout={chartLayout}
          />

          {/* Spending by Category: Shared Donut + Interactive Ranked List */}
          {categoryBreakdown.length > 0 && (
            <DonutBreakdownCard
              title="Category Share"
              subtitle={`Ranked by total spend over the last ${windowMonths} months — click a slice or row to inspect its monthly trend`}
              centerLabel="Total Spent"
              totalCents={trends.summary.totalSpentCents}
              items={trendsDonutItems}
              currency={currency}
              locale={locale}
              layout="split"
              isCompact={isCompact}
              selectedKey={
                selectedCategory
                  ? (selectedCategory.categoryId ?? UNCATEGORIZED_SLICE_KEY)
                  : null
              }
              onSelectKey={setSelectedCategoryKey}
              emptyMessage="No expenses recorded in this period."
              footnote={trendsDonutFootnote}
            />
          )}

          {/* Selected Category Multi-Month Trend */}
          {selectedCategory && (
            <Card className="p-4 sm:p-6 overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    className="h-3 w-3 rounded-full shrink-0"
                    style={{ backgroundColor: selectedCategory.color }}
                  />
                  <div className="min-w-0">
                    <h2 className="text-sm font-semibold text-ink break-words">
                      {selectedCategory.categoryName} — Monthly Trend
                    </h2>
                    <p className="text-xs text-ink-muted mt-0.5">
                      {selectedCategory.groupName} · Avg{' '}
                      <span className="tabular-nums font-medium text-ink">
                        {formatCents(selectedCategory.avgMonthlySpentCents, currency, locale)}/mo
                      </span>
                    </p>
                  </div>
                </div>
                <Badge tone="neutral" className="shrink-0 tabular-nums">
                  Total: {formatCents(selectedCategory.totalSpentCents, currency, locale)}
                </Badge>
              </div>

              <div className="h-[200px] sm:h-[220px] w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart
                    data={categoryTrendData}
                    margin={chartLayout.cartesianMargin}
                  >
                    <defs>
                      <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor={selectedCategory.color} stopOpacity={0.28} />
                        <stop offset="95%" stopColor={selectedCategory.color} stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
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
                      content={({ active, payload }) => {
                        if (!active || !payload?.length) return null;
                        const pt = payload[0].payload as { label: string; spentCents: number };
                        return (
                          <div className="rounded-xl border border-border-soft bg-surface px-3 py-2 text-xs shadow-lg">
                            <div className="font-semibold text-ink">{pt.label}</div>
                            <div className="mt-0.5 tabular-nums text-ink-muted">
                              Spent:{' '}
                              <span className="font-semibold text-ink">
                                {formatCents(pt.spentCents, currency, locale)}
                              </span>
                            </div>
                          </div>
                        );
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="spentCents"
                      stroke={selectedCategory.color}
                      strokeWidth={2.5}
                      fill={`url(#${gradientId})`}
                      dot={{ r: 3.5, fill: 'var(--bg-surface)', stroke: selectedCategory.color, strokeWidth: 2 }}
                      activeDot={{ r: 5 }}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
