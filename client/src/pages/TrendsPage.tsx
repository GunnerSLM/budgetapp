import { useEffect, useId, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Area,
  AreaChart,
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Plus, TrendingUp, Upload } from 'lucide-react';
import {
  formatCents,
  type TrendsCategoryBreakdownItem,
  type TrendsMonthlyPoint,
} from '@budgetapp/shared';
import { useSettings, useTrends } from '../hooks/useApi';
import { Badge, Button, Card, QueryErrorState } from '../components/ui';
import { AccountOverlayChart } from '../components/AccountOverlayChart';
import { PageSkeleton } from '../components/Skeletons';
import {
  applyTrendsAccountParam,
  applyTrendsViewParam,
  buildCashflowChartData,
  formatAccountSeriesLabel,
  formatCompactAxis,
  formatShortMonth,
  getAccountsForOverlayMetric,
  getOverlayMetricFromView,
  getTrendsChartLayout,
  overlayMetricToView,
  parseTrendsAccountParam,
  parseTrendsViewParam,
  pruneHiddenAccountIds,
  resolveSelectedCashflowAccount,
  toggleHiddenAccountId,
  type AccountOverlayMetric,
  type TrendsCardView,
} from '../lib/trendsChart';

function useIsCompactViewport(): boolean {
  const [isCompact, setIsCompact] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 639px)').matches : false,
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(max-width: 639px)');
    const onChange = (e: MediaQueryListEvent) => setIsCompact(e.matches);
    setIsCompact(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return isCompact;
}

export function TrendsPage({ onOpenQuickAdd }: { onOpenQuickAdd: () => void }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const monthsParam = searchParams.get('months');
  const windowMonths: 6 | 12 = monthsParam === '12' ? 12 : 6;
  const setWindowMonths = (m: 6 | 12) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('months', String(m));
      return next;
    });
  };
  const cardView: TrendsCardView = parseTrendsViewParam(searchParams.get('view'));
  const setCardView = (view: TrendsCardView) => {
    setSearchParams((prev) => applyTrendsViewParam(prev, view));
  };
  const accountParam = parseTrendsAccountParam(searchParams.get('account'));
  const setSelectedAccountId = (accountId: string | null) => {
    setSearchParams((prev) => applyTrendsAccountParam(prev, accountId));
  };
  const { data: trends, isLoading, isError, error, refetch } = useTrends(windowMonths);
  const { data: settings } = useSettings();

  const currency = settings?.currencyCode ?? 'USD';
  const locale = settings?.locale ?? 'en-US';

  const [selectedCategoryKey, setSelectedCategoryKey] = useState<string | null>(null);
  const [hiddenAccountIds, setHiddenAccountIds] = useState<Set<string>>(() => new Set());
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
        (c) => (c.categoryId ?? '__uncategorized__') === selectedCategoryKey,
      ) ?? categoryBreakdown[0]
    );
  }, [categoryBreakdown, selectedCategoryKey]);

  const spansMultipleYears = useMemo(() => {
    if (!trends) return false;
    return trends.startMonth.slice(0, 4) !== trends.endMonth.slice(0, 4);
  }, [trends]);

  const cashflowByAccount = useMemo(
    () => trends?.cashflowByAccount ?? [],
    [trends?.cashflowByAccount],
  );

  const selectedCashflowAccount = useMemo(
    () => resolveSelectedCashflowAccount(cashflowByAccount, accountParam),
    [cashflowByAccount, accountParam],
  );

  const cashflowChartData = useMemo(() => {
    if (!trends) return [];
    const series = selectedCashflowAccount
      ? selectedCashflowAccount.monthlySeries
      : trends.monthlyCashflow;
    return buildCashflowChartData(series, locale, spansMultipleYears);
  }, [trends, selectedCashflowAccount, locale, spansMultipleYears]);

  const overlayMetric = getOverlayMetricFromView(cardView);

  const overlayAccounts = useMemo(
    () => (overlayMetric ? getAccountsForOverlayMetric(cashflowByAccount, overlayMetric) : []),
    [cashflowByAccount, overlayMetric],
  );

  const effectiveHiddenAccountIds = useMemo(
    () => pruneHiddenAccountIds(hiddenAccountIds, cashflowByAccount),
    [hiddenAccountIds, cashflowByAccount],
  );

  useEffect(() => {
    if (effectiveHiddenAccountIds.size !== hiddenAccountIds.size) {
      setHiddenAccountIds(effectiveHiddenAccountIds);
    }
  }, [effectiveHiddenAccountIds, hiddenAccountIds.size]);

  const handleToggleAccount = (accountId: string) => {
    setHiddenAccountIds((prev) => toggleHiddenAccountId(prev, accountId));
  };

  const handleShowAllAccounts = () => {
    setHiddenAccountIds(new Set());
  };

  const handleChangeOverlayMetric = (metric: AccountOverlayMetric) => {
    setCardView(overlayMetricToView(metric));
  };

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
      trends.incomeByAccount.length > 0 ||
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

          {/* Monthly Cashflow / By Account Overlay Chart */}
          <Card className="p-4 sm:p-6 overflow-hidden">
            <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
              <div>
                <h2 className="text-sm font-semibold text-ink">Monthly Cashflow</h2>
                <p className="text-xs text-ink-muted mt-0.5">
                  {overlayMetric === 'income'
                    ? 'Monthly income overlaid by Account (transfers excluded)'
                    : overlayMetric === 'expenses'
                      ? 'Monthly expenses overlaid by Account (transfers excluded)'
                      : overlayMetric === 'net'
                        ? 'Monthly net cashflow overlaid by Account (transfers excluded)'
                        : selectedCashflowAccount
                          ? `${formatAccountSeriesLabel(selectedCashflowAccount.accountName, selectedCashflowAccount.isArchived)} · Income vs. expenses with net monthly savings (transfers excluded)`
                          : 'Income vs. expenses with net monthly savings'}
                </p>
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
                      isActive: overlayMetric === null,
                      onSelect: () => setCardView('cashflow'),
                    },
                    {
                      id: 'by-account',
                      label: 'By Account',
                      isActive: overlayMetric !== null,
                      onSelect: () => setCardView(overlayMetric ? cardView : 'income-by-account'),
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

            {overlayMetric === null ? (
              <>
                {cashflowByAccount.length > 0 && (
                  <div
                    className="flex flex-wrap items-center gap-2 mb-4"
                    role="group"
                    aria-label="Filter cashflow by Account"
                  >
                    <button
                      type="button"
                      aria-pressed={selectedCashflowAccount === null}
                      onClick={() => setSelectedAccountId(null)}
                      className={`inline-flex items-center rounded-full border px-3 py-2 sm:py-1 min-h-[44px] sm:min-h-0 text-xs font-medium transition-colors cursor-pointer ${
                        selectedCashflowAccount === null
                          ? 'border-sage bg-sage text-white'
                          : 'border-border-soft bg-surface text-ink-muted hover:text-ink hover:bg-surface-subtle'
                      }`}
                    >
                      All Accounts
                    </button>
                    {cashflowByAccount.map((acc) => {
                      const isSelected = selectedCashflowAccount?.accountId === acc.accountId;
                      const label = formatAccountSeriesLabel(acc.accountName, acc.isArchived);
                      return (
                        <button
                          key={acc.accountId}
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() => setSelectedAccountId(acc.accountId)}
                          className={`inline-flex items-center rounded-full border px-3 py-2 sm:py-1 min-h-[44px] sm:min-h-0 text-xs font-medium transition-colors cursor-pointer ${
                            isSelected
                              ? 'border-sage bg-sage text-white'
                              : 'border-border-soft bg-surface text-ink-muted hover:text-ink hover:bg-surface-subtle'
                          }`}
                        >
                          {label}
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

                  {selectedCashflowAccount && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
                      <span>
                        Income{' '}
                        <span className="font-medium text-sage">
                          {formatCents(selectedCashflowAccount.totalIncomeCents, currency, locale)}
                        </span>
                      </span>
                      <span>
                        Expenses{' '}
                        <span className="font-medium text-terracotta">
                          {formatCents(selectedCashflowAccount.totalSpentCents, currency, locale)}
                        </span>
                      </span>
                      <span>
                        Net{' '}
                        <span
                          className={`font-semibold ${
                            selectedCashflowAccount.netSavingsCents < 0
                              ? 'text-terracotta'
                              : 'text-ink'
                          }`}
                        >
                          {formatCents(selectedCashflowAccount.netSavingsCents, currency, locale, {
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
                      data={cashflowChartData}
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
                        dot={{ r: 3, fill: 'var(--bg-surface)', stroke: 'var(--text-ink)', strokeWidth: 2 }}
                        activeDot={{ r: 5 }}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              </>
            ) : (
              <AccountOverlayChart
                accounts={overlayAccounts}
                months={trends.monthlyCashflow}
                metric={overlayMetric}
                onChangeMetric={handleChangeOverlayMetric}
                hiddenAccountIds={effectiveHiddenAccountIds}
                onToggleAccount={handleToggleAccount}
                onShowAll={handleShowAllAccounts}
                currency={currency}
                locale={locale}
                windowMonths={windowMonths}
                spansMultipleYears={spansMultipleYears}
                chartLayout={chartLayout}
              />
            )}
          </Card>

          {/* Spending by Category: Donut + Interactive Ranked List */}
          {categoryBreakdown.length > 0 && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <Card className="p-4 sm:p-6 lg:col-span-5 flex flex-col min-w-0">
                <div>
                  <h2 className="text-sm font-semibold text-ink">Category Share</h2>
                  <p className="text-xs text-ink-muted mt-0.5">
                    Tap or click a slice or row to inspect its monthly trend
                  </p>
                </div>

                <div className="relative mt-4 h-[220px] sm:h-[230px] min-h-[220px] w-full shrink-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={categoryBreakdown}
                        dataKey="totalSpentCents"
                        nameKey="categoryName"
                        cx="50%"
                        cy="50%"
                        innerRadius={chartLayout.pieInnerRadius}
                        outerRadius={chartLayout.pieOuterRadius}
                        paddingAngle={2}
                        stroke="none"
                        onClick={(_data, index) => {
                          const item = categoryBreakdown[index];
                          if (item) {
                            setSelectedCategoryKey(item.categoryId ?? '__uncategorized__');
                          }
                        }}
                        className="cursor-pointer outline-none"
                      >
                        {categoryBreakdown.map((item) => {
                          const key = item.categoryId ?? '__uncategorized__';
                          const isSelected = key === (selectedCategory?.categoryId ?? '__uncategorized__');
                          return (
                            <Cell
                              key={key}
                              fill={item.color}
                              opacity={isSelected ? 1 : 0.78}
                            />
                          );
                        })}
                      </Pie>
                      <Tooltip
                        content={({ active, payload }) => {
                          if (!active || !payload?.length) return null;
                          const item = payload[0].payload as TrendsCategoryBreakdownItem;
                          return (
                            <div className="rounded-xl border border-border-soft bg-surface px-3 py-2 text-xs shadow-lg">
                              <div className="font-semibold text-ink">{item.categoryName}</div>
                              <div className="mt-0.5 tabular-nums text-ink-muted">
                                {formatCents(item.totalSpentCents, currency, locale)} ({item.sharePct}%)
                              </div>
                            </div>
                          );
                        }}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-3">
                    <span className="text-[11px] font-medium text-ink-muted">Total Spent</span>
                    <span className="max-w-[96px] sm:max-w-[108px] truncate text-sm font-semibold tabular-nums text-ink">
                      {formatCents(trends.summary.totalSpentCents, currency, locale)}
                    </span>
                  </div>
                </div>
              </Card>

              <Card className="overflow-hidden lg:col-span-7 flex flex-col min-w-0">
                <div className="border-b border-border-soft px-4 py-3.5 sm:px-5 sm:py-4">
                  <h2 className="text-sm font-semibold text-ink">Spending by Category</h2>
                  <p className="text-xs text-ink-muted mt-0.5">
                    Ranked by total spend over the last {windowMonths} months
                  </p>
                </div>

                <div className="divide-y divide-border-soft max-h-[340px] overflow-y-auto">
                  {categoryBreakdown.map((item) => {
                    const key = item.categoryId ?? '__uncategorized__';
                    const isSelected =
                      key === (selectedCategory?.categoryId ?? '__uncategorized__');
                    const barPct = Math.max(2, Math.min(100, item.sharePct));
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setSelectedCategoryKey(key)}
                        className={`w-full min-h-[44px] px-4 py-3.5 sm:px-5 text-left transition-colors cursor-pointer ${
                          isSelected ? 'bg-surface-subtle/80' : 'hover:bg-surface-subtle/40'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-3 text-sm">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className="h-2.5 w-2.5 shrink-0 rounded-full"
                              style={{ backgroundColor: item.color }}
                            />
                            <span className="font-medium text-ink truncate">
                              {item.categoryName}
                            </span>
                            <span className="hidden sm:inline text-xs text-ink-muted truncate">
                              {item.groupName}
                            </span>
                          </div>
                          <div className="shrink-0 text-right tabular-nums">
                            <span className="font-semibold text-ink">
                              {formatCents(item.totalSpentCents, currency, locale)}
                            </span>
                            <span className="ml-2 text-xs text-ink-muted">{item.sharePct}%</span>
                          </div>
                        </div>

                        <div className="mt-2 flex items-center gap-3">
                          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-subtle">
                            <div
                              className="h-full rounded-full transition-all"
                              style={{ width: `${barPct}%`, backgroundColor: item.color }}
                            />
                          </div>
                          <span className="shrink-0 text-[11px] text-ink-muted tabular-nums">
                            {formatCents(item.avgMonthlySpentCents, currency, locale)}/mo
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </Card>
            </div>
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
