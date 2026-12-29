import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeftRight,
  ArrowRight,
  CalendarClock,
  Check,
  Plus,
  RefreshCw,
  Split,
} from 'lucide-react';
import {
  currentYearMonth,
  formatCents,
  formatDisplayDate,
  isValidYearMonth,
  type TransactionDetail,
} from '@budgetapp/shared';
import { useAccounts, useLogRecurring, useOverview, useSettings } from '../hooks/useApi';
import { MonthSwitcher } from '../components/MonthSwitcher';
import { BudgetProgressBar } from '../components/BudgetProgressBar';
import { DonutBreakdownCard } from '../components/DonutBreakdownCard';
import { TransactionDrawer } from '../components/TransactionDrawer';
import { Badge, Button, Card, DEFAULT_CATEGORY_COLOR, QueryErrorState } from '../components/ui';
import { PageSkeleton } from '../components/Skeletons';
import { useToast } from '../components/ToastProvider';
import {
  buildTransactionsDrilldownHref,
  getNetRefundReconciliationDiffCents,
  type DonutBreakdownItem,
} from '../lib/donutChart';

export function OverviewPage({ onOpenQuickAdd }: { onOpenQuickAdd: () => void }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const monthParam = searchParams.get('month');
  const month = monthParam && isValidYearMonth(monthParam) ? monthParam : currentYearMonth();
  const setMonth = (nextMonth: string) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('month', nextMonth);
      return next;
    });
  };

  const { data: overview, isLoading, isError, error, refetch } = useOverview(month);
  const { data: accounts = [] } = useAccounts(false);
  const { data: settings } = useSettings();
  const logRecurring = useLogRecurring();
  const { showToast } = useToast();
  const [selectedTx, setSelectedTx] = useState<TransactionDetail | null>(null);
  const [loggingId, setLoggingId] = useState<string | null>(null);

  const currency = settings?.currencyCode ?? 'USD';
  const locale = settings?.locale ?? 'en-US';

  const spendingItems = useMemo<DonutBreakdownItem[]>(() => {
    if (!overview) return [];
    return overview.spendingBreakdown.map((item) => ({
      key: item.categoryId ?? '__uncategorized__',
      label: item.isArchived ? `${item.categoryName} (Archived)` : item.categoryName,
      sublabel: item.groupName,
      color: item.color,
      amountCents: item.spentCents,
      sharePct: item.sharePct,
      drilldownHref: buildTransactionsDrilldownHref({ categoryId: item.categoryId, month }),
    }));
  }, [overview, month]);

  const spendingBreakdownTotalCents = useMemo(
    () => spendingItems.reduce((sum, item) => sum + item.amountCents, 0),
    [spendingItems],
  );
  const netRefundDiffCents = overview
    ? getNetRefundReconciliationDiffCents(spendingBreakdownTotalCents, overview.summary.spentCents)
    : 0;

  const summary = overview?.summary;
  const pctUsed =
    summary && summary.effectiveBudgetCents > 0
      ? Math.round((summary.spentCents / summary.effectiveBudgetCents) * 100)
      : 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Overview</h1>
          <p className="text-sm text-ink-muted mt-0.5">
            Your monthly financial snapshot at a glance.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
          <MonthSwitcher month={month} onChange={setMonth} locale={locale} />
          <Button onClick={onOpenQuickAdd} className="min-h-[44px] w-full sm:min-h-0 sm:w-auto">
            <Plus className="h-4 w-4" />
            Add Transaction
          </Button>
        </div>
      </div>

      {/* Onboarding prompt if no accounts yet */}
      {accounts.length === 0 && (
        <Card className="p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4 bg-sage-soft/50 border-sage/20">
          <div>
            <h2 className="text-sm font-semibold text-ink">Welcome to BudgetApp</h2>
            <p className="text-xs text-ink-muted mt-0.5">
              Start by adding your checking, savings, or credit card accounts to track balances and
              transactions.
            </p>
          </div>
          <Link to="/accounts">
            <Button size="sm" className="min-h-[44px] sm:min-h-0">
              Set up Accounts <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </Link>
        </Card>
      )}

      {isError ? (
        <QueryErrorState
          title="Could not load overview"
          error={error}
          onRetry={() => refetch()}
        />
      ) : isLoading || !summary ? (
        <PageSkeleton cards={3} rows={5} />
      ) : (
        <>
          {/* 3 Warm Summary Cards */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
            <Card className="p-4 sm:p-5">
              <div className="text-xs font-medium text-ink-muted">Income</div>
              <div className="mt-1.5 text-2xl font-semibold tabular-nums text-sage">
                {formatCents(summary.incomeCents, currency, locale)}
              </div>
              <div className="mt-1 text-xs text-ink-muted tabular-nums">
                Net cashflow:{' '}
                <span className={summary.netCashflowCents < 0 ? 'text-terracotta' : 'text-ink'}>
                  {formatCents(summary.netCashflowCents, currency, locale, { showSign: true })}
                </span>
              </div>
            </Card>

            <Card className="p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-ink-muted">Spent</span>
                <span className="text-xs font-medium tabular-nums text-ink-muted">
                  {pctUsed}% of budget
                </span>
              </div>
              <div className="mt-1.5 text-2xl font-semibold tabular-nums text-ink">
                {formatCents(summary.spentCents, currency, locale)}
              </div>
              <div className="mt-2.5">
                <BudgetProgressBar
                  spentCents={summary.spentCents}
                  limitCents={summary.effectiveBudgetCents}
                />
              </div>
            </Card>

            <Card className="p-4 sm:p-5">
              <div className="text-xs font-medium text-ink-muted">Budget Remaining</div>
              <div
                className={`mt-1.5 text-2xl font-semibold tabular-nums ${
                  summary.remainingBudgetCents < 0 ? 'text-terracotta' : 'text-sage'
                }`}
              >
                {formatCents(summary.remainingBudgetCents, currency, locale)}
              </div>
              <div className="mt-1 text-xs text-ink-muted tabular-nums">
                of {formatCents(summary.effectiveBudgetCents, currency, locale)} budgeted
              </div>
            </Card>
          </div>

          {summary.uncategorizedCount > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber/30 bg-amber-soft/70 px-4 py-3 text-xs text-amber">
              <div className="flex items-center gap-2 min-w-0">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>
                  {summary.uncategorizedCount} uncategorized{' '}
                  {summary.uncategorizedCount === 1 ? 'transaction' : 'transactions'} this month.
                </span>
              </div>
              <Link
                to={`/transactions?month=${month}&uncategorized=1`}
                className="inline-flex min-h-[44px] items-center font-semibold hover:underline sm:min-h-0"
              >
                Review in Transactions →
              </Link>
            </div>
          )}

          {/* Upcoming Bills & Income */}
          {overview.upcomingRecurring.length > 0 && (
            <Card className="overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-soft px-4 py-3 sm:px-5 sm:py-3.5">
                <div className="flex items-center gap-2">
                  <CalendarClock className="h-4 w-4 shrink-0 text-sage" />
                  <h2 className="text-sm font-semibold text-ink">Upcoming Bills & Income</h2>
                </div>
                <Link
                  to="/settings?tab=recurring"
                  className="inline-flex min-h-[44px] items-center gap-1 text-xs font-medium text-sage hover:underline sm:min-h-0"
                >
                  Manage recurring <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
              <div className="divide-y divide-border-soft">
                {overview.upcomingRecurring.map((item) => (
                  <div
                    key={item.id}
                    className="flex flex-col gap-2.5 px-4 py-3.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3 sm:px-5 sm:py-3"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                        <span className="text-sm font-medium text-ink break-words">{item.name}</span>
                        <Badge>{item.cadence}</Badge>
                        {item.categoryName && <Badge>{item.categoryName}</Badge>}
                      </div>
                      <div className="mt-0.5 text-xs text-ink-muted">
                        Due {formatDisplayDate(item.nextDueDate, locale)}
                        {item.accountName ? ` · ${item.accountName}` : ''}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-3 sm:justify-end">
                      <span
                        className={`text-sm font-semibold tabular-nums ${
                          item.amountCents > 0 ? 'text-sage' : 'text-ink'
                        }`}
                      >
                        {formatCents(item.amountCents, currency, locale, { showSign: true })}
                      </span>
                      <Button
                        variant="secondary"
                        size="sm"
                        className="min-h-[44px] min-w-[44px] px-4 sm:min-h-0 sm:min-w-0 sm:px-3"
                        disabled={loggingId === item.id}
                        onClick={async () => {
                          setLoggingId(item.id);
                          try {
                            await logRecurring.mutateAsync({ id: item.id });
                            showToast(`Logged "${item.name}"`, 'success');
                          } catch (err) {
                            showToast(
                              err instanceof Error ? err.message : 'Failed to log recurring item',
                            );
                          } finally {
                            setLoggingId(null);
                          }
                        }}
                      >
                        <Check className="h-3.5 w-3.5 text-sage" />
                        Log
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {/* 2-column main content: Spending Breakdown + Budget Snapshot */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <DonutBreakdownCard
              title="Spending Breakdown"
              subtitle="Expenses by category for this month"
              centerLabel="Total Spent"
              totalCents={overview.summary.spentCents}
              items={spendingItems}
              currency={currency}
              locale={locale}
              layout="stacked"
              emptyMessage="No expenses recorded for this month."
              emptySubtext="Expenses you log or import will appear here by category."
              footnote={
                netRefundDiffCents > 0
                  ? `Net refunds of ${formatCents(netRefundDiffCents, currency, locale)} in other categories reduce net Total Spent.`
                  : undefined
              }
              headerAction={
                <Link
                  to="/trends"
                  className="inline-flex min-h-[44px] items-center gap-1 text-xs font-medium text-sage hover:underline sm:min-h-0"
                >
                  Trends <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              }
            />

            {/* Budget Snapshot */}
            <Card className="flex flex-col overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-soft px-4 py-3.5 sm:px-5 sm:py-4">
                <div>
                  <h2 className="text-sm font-semibold text-ink">Budget Snapshot</h2>
                  <p className="text-xs text-ink-muted mt-0.5">
                    Categories closest to or over limit
                  </p>
                </div>
                <Link
                  to={`/budget?month=${month}`}
                  className="inline-flex min-h-[44px] items-center gap-1 text-xs font-medium text-sage hover:underline sm:min-h-0"
                >
                  Full budget <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>

              <div className="divide-y divide-border-soft flex-1">
                {overview.budgetSnapshot.length === 0 ? (
                  <div className="p-6 text-center text-xs text-ink-muted">
                    Set monthly category limits on the Budget screen to see progress here.
                  </div>
                ) : (
                  overview.budgetSnapshot.map((cat) => {
                    const isOver = cat.remainingCents < 0;
                    return (
                      <div key={cat.id} className="px-4 py-3.5 sm:px-5 space-y-2">
                        <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-2 text-sm">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="h-2.5 w-2.5 shrink-0 rounded-full"
                              style={{ backgroundColor: cat.color ?? DEFAULT_CATEGORY_COLOR }}
                            />
                            <span className="font-medium text-ink truncate">{cat.name}</span>
                            {cat.rolloverEnabled && (
                              <RefreshCw className="h-3 w-3 shrink-0 text-sage" />
                            )}
                          </div>
                          <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-xs tabular-nums sm:shrink-0 sm:justify-end">
                            <span>
                              <span className="font-semibold text-ink">
                                {formatCents(cat.spentCents, currency, locale)}
                              </span>
                              <span className="text-ink-muted">
                                {' '}
                                / {formatCents(cat.effectiveLimitCents, currency, locale)}
                              </span>
                            </span>
                            <span
                              className={`font-medium ${
                                isOver ? 'text-terracotta' : 'text-sage'
                              }`}
                            >
                              {isOver
                                ? `(${formatCents(Math.abs(cat.remainingCents), currency, locale)} over)`
                                : `(${formatCents(cat.remainingCents, currency, locale)} left)`}
                            </span>
                          </div>
                        </div>
                        <BudgetProgressBar
                          spentCents={cat.spentCents}
                          limitCents={cat.effectiveLimitCents}
                          heightClass="h-1.5"
                        />
                      </div>
                    );
                  })
                )}
              </div>
            </Card>
          </div>

          {/* Recent Activity */}
          <Card className="flex flex-col overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-soft px-4 py-3.5 sm:px-5 sm:py-4">
                <div>
                  <h2 className="text-sm font-semibold text-ink">Recent Activity</h2>
                  <p className="text-xs text-ink-muted mt-0.5">Latest entries this month</p>
                </div>
                <Link
                  to={`/transactions?month=${month}`}
                  className="inline-flex min-h-[44px] items-center gap-1 text-xs font-medium text-sage hover:underline sm:min-h-0"
                >
                  All transactions <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>

              <div className="divide-y divide-border-soft flex-1">
                {overview.recentTransactions.length === 0 ? (
                  <div className="p-8 text-center">
                    <p className="text-xs text-ink-muted">
                      No transactions recorded for this month yet.
                    </p>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={onOpenQuickAdd}
                      className="mt-3 min-h-[44px] sm:min-h-0"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Log a transaction
                    </Button>
                  </div>
                ) : (
                  overview.recentTransactions.map((tx) => (
                    <button
                      key={tx.id}
                      type="button"
                      onClick={() => setSelectedTx(tx)}
                      className="flex min-h-[56px] w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-surface-subtle/50 transition-colors cursor-pointer sm:min-h-0 sm:px-5"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium text-ink">{tx.payee}</div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-muted">
                          <span>{formatDisplayDate(tx.date, locale)}</span>
                          {tx.isTransfer ? (
                            <Badge tone="sage">
                              <ArrowLeftRight className="h-2.5 w-2.5" />
                              Transfer
                            </Badge>
                          ) : tx.splits.length >= 2 ? (
                            <Badge>
                              <Split className="h-2.5 w-2.5" />
                              Split ({tx.splits.length})
                            </Badge>
                          ) : tx.categoryName ? (
                            <Badge>{tx.categoryName}</Badge>
                          ) : (
                            <Badge tone="amber">Uncategorized</Badge>
                          )}
                        </div>
                      </div>
                      <div
                        className={`shrink-0 text-sm font-semibold tabular-nums ${
                          tx.isTransfer
                            ? 'text-ink-muted'
                            : tx.amountCents > 0
                              ? 'text-sage'
                              : 'text-ink'
                        }`}
                      >
                        {formatCents(tx.amountCents, currency, locale, { showSign: true })}
                      </div>
                    </button>
                  ))
                )}
              </div>
            </Card>
        </>
      )}

      <TransactionDrawer transaction={selectedTx} onClose={() => setSelectedTx(null)} />
    </div>
  );
}
