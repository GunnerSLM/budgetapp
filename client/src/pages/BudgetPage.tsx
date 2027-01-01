import React, { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Check, FolderPlus, Pencil, Plus, RefreshCw, RotateCcw, X } from 'lucide-react';
import {
  centsToInputString,
  currentYearMonth,
  formatCents,
  isValidYearMonth,
  parseCurrencyToCents,
  type Category,
  type CategoryGroupWithCategories,
  type MonthlyBudgetCategory,
} from '@budgetapp/shared';
import {
  useCategories,
  useClearMonthlyBudgetOverride,
  useMonthlyBudget,
  useSetMonthlyBudget,
  useSettings,
} from '../hooks/useApi';
import { MonthSwitcher } from '../components/MonthSwitcher';
import { BudgetProgressBar } from '../components/BudgetProgressBar';
import { DonutBreakdownCard } from '../components/DonutBreakdownCard';
import { CategoryModal } from '../components/CategoryModal';
import { CategoryGroupModal } from '../components/CategoryGroupModal';
import { Badge, Button, Card, DEFAULT_CATEGORY_COLOR, QueryErrorState } from '../components/ui';
import { PageSkeleton } from '../components/Skeletons';
import { useToast } from '../components/ToastProvider';
import { buildBudgetAllocationItems } from '../lib/donutChart';
import { buildTransactionsHref } from '../lib/transactionFilters';

export function BudgetPage() {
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

  const { data: budget, isLoading, isError, error, refetch } = useMonthlyBudget(month);
  const { data: rawGroups = [] } = useCategories(false);
  const { data: settings } = useSettings();
  const setMonthlyBudget = useSetMonthlyBudget();
  const clearOverride = useClearMonthlyBudgetOverride();
  const { showToast } = useToast();

  // Inline limit editing state
  const [editingLimitCatId, setEditingLimitCatId] = useState<string | null>(null);
  const [limitDraft, setLimitDraft] = useState('');
  const [applyToDefault, setApplyToDefault] = useState(false);

  // Category & group modals
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [editingCat, setEditingCat] = useState<Category | null>(null);
  const [defaultGroupId, setDefaultGroupId] = useState<string | undefined>(undefined);

  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<CategoryGroupWithCategories | null>(null);

  const currency = settings?.currencyCode ?? 'USD';
  const locale = settings?.locale ?? 'en-US';

  const startInlineEdit = (cat: MonthlyBudgetCategory) => {
    setEditingLimitCatId(cat.id);
    setLimitDraft(centsToInputString(cat.limitCents));
    setApplyToDefault(false);
  };

  const cancelInlineEdit = () => {
    setEditingLimitCatId(null);
    setLimitDraft('');
  };

  const commitInlineEdit = async (catId: string) => {
    const cents = parseCurrencyToCents(limitDraft);
    if (cents === null || cents < 0) {
      showToast('Please enter a valid non-negative limit.');
      return;
    }
    try {
      await setMonthlyBudget.mutateAsync({
        month,
        categoryId: catId,
        input: { limitCents: cents, applyToDefault },
      });
      setEditingLimitCatId(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update monthly limit');
    }
  };

  const handleClearOverride = async (catId: string) => {
    try {
      await clearOverride.mutateAsync({ month, categoryId: catId });
      showToast('Reverted to default monthly limit', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to reset monthly limit');
    }
  };

  const openEditCategory = (cat: MonthlyBudgetCategory) => {
    setEditingCat({
      id: cat.id,
      groupId: cat.groupId,
      name: cat.name,
      icon: cat.icon,
      color: cat.color,
      defaultMonthlyLimitCents: cat.defaultMonthlyLimitCents,
      rolloverEnabled: cat.rolloverEnabled,
      rolloverStartMonth: cat.rolloverStartMonth,
      isArchived: false,
      sortOrder: cat.sortOrder,
    });
    setDefaultGroupId(cat.groupId);
    setCatModalOpen(true);
  };

  const openAddCategory = (groupId: string) => {
    setEditingCat(null);
    setDefaultGroupId(groupId);
    setCatModalOpen(true);
  };

  const openEditGroup = (groupId: string) => {
    const found = rawGroups.find((g) => g.id === groupId) ?? null;
    setEditingGroup(found);
    setGroupModalOpen(true);
  };

  const expenseGroups = budget?.groups.filter((g) => g.kind === 'expense') ?? [];
  const incomeGroups = budget?.groups.filter((g) => g.kind === 'income') ?? [];
  const allocationItems = useMemo(
    () => (budget ? buildBudgetAllocationItems(budget.groups, month) : []),
    [budget, month],
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Budget</h1>
          <p className="text-sm text-ink-muted mt-0.5">
            Click any monthly limit to edit it inline, or toggle rollover for sinking funds.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
          <MonthSwitcher month={month} onChange={setMonth} locale={locale} />
          <Button
            variant="secondary"
            size="sm"
            className="min-h-[44px] w-full sm:min-h-0 sm:w-auto"
            onClick={() => {
              setEditingGroup(null);
              setGroupModalOpen(true);
            }}
          >
            <FolderPlus className="h-4 w-4" />
            New Group
          </Button>
        </div>
      </div>

      {/* Summary strip */}
      {budget && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
          <Card className="p-4 sm:p-5">
            <div className="text-xs font-medium text-ink-muted">Monthly Budget</div>
            <div className="mt-1.5 text-2xl font-semibold tabular-nums text-ink">
              {formatCents(budget.summary.totalEffectiveBudgetCents, currency, locale)}
            </div>
            <div className="mt-1 text-xs text-ink-muted tabular-nums">
              {budget.summary.totalCarryoverCents > 0
                ? `${formatCents(budget.summary.totalBudgetedCents, currency, locale)} base + ${formatCents(budget.summary.totalCarryoverCents, currency, locale)} rollover`
                : 'Base monthly limits'}
            </div>
          </Card>

          <Card className="p-4 sm:p-5">
            <div className="text-xs font-medium text-ink-muted">Spent This Month</div>
            <div className="mt-1.5 text-2xl font-semibold tabular-nums text-ink">
              {formatCents(budget.summary.totalSpentCents, currency, locale)}
            </div>
            <div className="mt-2">
              <BudgetProgressBar
                spentCents={budget.summary.totalSpentCents}
                limitCents={budget.summary.totalEffectiveBudgetCents}
              />
            </div>
          </Card>

          <Card className="p-4 sm:p-5">
            <div className="text-xs font-medium text-ink-muted">Remaining</div>
            <div
              className={`mt-1.5 text-2xl font-semibold tabular-nums ${
                budget.summary.totalRemainingCents < 0 ? 'text-terracotta' : 'text-sage'
              }`}
            >
              {formatCents(budget.summary.totalRemainingCents, currency, locale)}
            </div>
            <div className="mt-1 text-xs text-ink-muted tabular-nums">
              Income: {formatCents(budget.summary.totalIncomeCents, currency, locale)}
            </div>
          </Card>
        </div>
      )}

      {budget && budget.summary.uncategorizedExpenseCents > 0 && (
        <div className="rounded-2xl border border-amber/30 bg-amber-soft/70 px-4 py-3 text-xs text-amber flex flex-wrap items-center justify-between gap-2">
          <span>
            You have{' '}
            <strong className="tabular-nums">
              {formatCents(budget.summary.uncategorizedExpenseCents, currency, locale)}
            </strong>{' '}
            in uncategorized expenses this month (included in Total Spent).
          </span>
        </div>
      )}

      {budget && (
        <DonutBreakdownCard
          title="Budget Allocation"
          subtitle="Effective Budget by category (base limits + rollover)"
          centerLabel="Effective Budget"
          totalCents={budget.summary.totalEffectiveBudgetCents}
          items={allocationItems}
          currency={currency}
          locale={locale}
          layout="split"
          emptyMessage="No budget limits set for this month."
          emptySubtext="Set monthly limits on any expense category below to see your allocation."
        />
      )}

      {/* Expense Category Groups */}
      {isError ? (
        <QueryErrorState
          title="Could not load budget"
          error={error}
          onRetry={() => refetch()}
        />
      ) : isLoading ? (
        <PageSkeleton cards={0} rows={5} />
      ) : (
        <div className="space-y-5">
          {expenseGroups.length === 0 && (
            <Card className="p-10 text-center">
              <h2 className="text-base font-semibold text-ink">No budget groups yet</h2>
              <p className="text-sm text-ink-muted mt-1 max-w-sm mx-auto">
                Create a category group (like Living, Food, or Sinking Funds) to start setting
                monthly spending limits.
              </p>
              <Button
                className="mt-5"
                onClick={() => {
                  setEditingGroup(null);
                  setGroupModalOpen(true);
                }}
              >
                <FolderPlus className="h-4 w-4" />
                Create Category Group
              </Button>
            </Card>
          )}
          {expenseGroups.map((group) => (
            <Card key={group.id} className="overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-soft bg-surface-subtle/40 px-4 py-3 sm:px-5 sm:py-3.5">
                <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
                  <h2 className="truncate text-sm font-semibold text-ink">{group.name}</h2>
                  <button
                    type="button"
                    onClick={() => openEditGroup(group.id)}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-ink-muted hover:bg-surface-subtle hover:text-ink cursor-pointer sm:h-auto sm:w-auto sm:p-1"
                    title="Edit group"
                    aria-label={`Edit ${group.name} group`}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="flex w-full flex-wrap items-center justify-between gap-2 text-xs text-ink-muted tabular-nums sm:w-auto sm:justify-end sm:gap-4">
                  <span>
                    Spent:{' '}
                    <strong className="text-ink">
                      {formatCents(group.totalSpentCents, currency, locale)}
                    </strong>{' '}
                    / {formatCents(group.totalEffectiveLimitCents, currency, locale)}
                  </span>
                  <button
                    type="button"
                    onClick={() => openAddCategory(group.id)}
                    className="inline-flex min-h-[44px] items-center gap-1 rounded-lg px-3 py-2 text-xs font-medium text-sage hover:bg-sage-soft cursor-pointer sm:min-h-0 sm:px-2 sm:py-1"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Category
                  </button>
                </div>
              </div>

              {group.categories.length === 0 ? (
                <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-6 text-xs text-ink-muted sm:px-5">
                  <span>No categories in this group yet.</span>
                  <Button
                    variant="secondary"
                    size="sm"
                    className="min-h-[44px] sm:min-h-0"
                    onClick={() => openAddCategory(group.id)}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Category
                  </Button>
                </div>
              ) : (
                <div className="divide-y divide-border-soft">
                  {group.categories.map((cat) => {
                    const isEditing = editingLimitCatId === cat.id;
                    const isOver = cat.remainingCents < 0;
                    const transactionsHref = buildTransactionsHref({
                      categoryId: cat.id,
                      month,
                    });

                    return (
                      <div
                        key={cat.id}
                        className={`relative px-4 py-3.5 sm:px-5 sm:py-4 space-y-2.5 transition-colors ${
                          isEditing ? '' : 'hover:bg-surface-subtle/40'
                        }`}
                      >
                        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 min-w-0">
                            <span
                              className="h-2.5 w-2.5 shrink-0 rounded-full"
                              style={{ backgroundColor: cat.color ?? DEFAULT_CATEGORY_COLOR }}
                            />
                            <Link
                              to={transactionsHref}
                              className={`text-sm font-medium text-ink break-words sm:truncate rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sage focus-visible:ring-offset-2 ${
                                isEditing ? '' : "after:absolute after:inset-0 after:content-['']"
                              }`}
                            >
                              {cat.name}
                            </Link>

                            {cat.rolloverEnabled && (
                              <Badge tone="sage" className="tabular-nums">
                                <RefreshCw className="h-2.5 w-2.5" />
                                {cat.carryoverCents > 0
                                  ? `Rollover +${formatCents(cat.carryoverCents, currency, locale)}`
                                  : 'Rollover'}
                              </Badge>
                            )}

                            {cat.isMonthOverride && (
                              <span className="inline-flex items-center gap-1">
                                <Badge tone="neutral">Custom limit</Badge>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleClearOverride(cat.id);
                                  }}
                                  disabled={clearOverride.isPending}
                                  className="relative z-10 flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-ink-muted hover:bg-surface-subtle hover:text-ink cursor-pointer disabled:opacity-50 sm:h-auto sm:w-auto sm:p-1"
                                  title="Reset to default monthly limit"
                                  aria-label={`Reset ${cat.name} to default monthly limit`}
                                >
                                  <RotateCcw className="h-3.5 w-3.5 sm:h-3 sm:w-3" />
                                </button>
                              </span>
                            )}

                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openEditCategory(cat);
                              }}
                              className="relative z-10 flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-ink-muted/70 hover:bg-surface-subtle hover:text-ink cursor-pointer sm:h-auto sm:w-auto sm:p-1"
                              title="Edit category settings"
                              aria-label={`Edit ${cat.name} category`}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                          </div>

                          {/* Right side: spent / editable limit / remaining */}
                          <div className="flex items-center justify-between gap-3 text-sm tabular-nums sm:justify-end sm:gap-4">
                            {isEditing ? (
                              <form
                                onClick={(e) => e.stopPropagation()}
                                onSubmit={(e: React.FormEvent) => {
                                  e.preventDefault();
                                  commitInlineEdit(cat.id);
                                }}
                                className="relative z-10 flex w-full flex-wrap items-center gap-2 sm:w-auto"
                              >
                                <input
                                  inputMode="decimal"
                                  value={limitDraft}
                                  onChange={(e) => setLimitDraft(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Escape') cancelInlineEdit();
                                  }}
                                  className="min-h-[44px] w-28 flex-1 rounded-lg border border-sage bg-surface px-3 py-2 text-right text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-sage/20 sm:min-h-0 sm:w-24 sm:flex-initial sm:px-2.5 sm:py-1"
                                  autoFocus
                                />
                                <label className="inline-flex min-h-[44px] items-center gap-1.5 px-1 text-xs text-ink-muted cursor-pointer sm:min-h-0 sm:px-0">
                                  <input
                                    type="checkbox"
                                    checked={applyToDefault}
                                    onChange={(e) => setApplyToDefault(e.target.checked)}
                                    className="accent-sage"
                                  />
                                  Default
                                </label>
                                <button
                                  type="submit"
                                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-sage text-white hover:opacity-90 cursor-pointer sm:h-auto sm:w-auto sm:p-1.5"
                                  title="Save limit"
                                  aria-label={`Save limit for ${cat.name}`}
                                >
                                  <Check className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    cancelInlineEdit();
                                  }}
                                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-ink-muted hover:bg-surface-subtle cursor-pointer sm:h-auto sm:w-auto sm:p-1.5"
                                  title="Cancel"
                                  aria-label="Cancel editing limit"
                                >
                                  <X className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                                </button>
                              </form>
                            ) : (
                              <>
                                <div className="flex flex-wrap items-center gap-x-1 text-left sm:text-right">
                                  <span className="font-medium text-ink">
                                    {formatCents(cat.spentCents, currency, locale)}
                                  </span>
                                  <span className="text-ink-muted">/</span>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      startInlineEdit(cat);
                                    }}
                                    className="relative z-10 inline-flex min-h-[44px] items-center rounded-lg px-2.5 py-1.5 text-ink-muted hover:bg-surface-subtle hover:text-ink transition-colors cursor-pointer underline decoration-dotted underline-offset-4 sm:min-h-0 sm:px-1.5 sm:py-0.5"
                                    title="Click to edit monthly limit"
                                  >
                                    {formatCents(cat.limitCents, currency, locale)}
                                  </button>
                                </div>

                                <div
                                  className={`shrink-0 text-right font-semibold sm:min-w-[88px] ${
                                    isOver ? 'text-terracotta' : 'text-sage'
                                  }`}
                                >
                                  {isOver
                                    ? `${formatCents(Math.abs(cat.remainingCents), currency, locale)} over`
                                    : `${formatCents(cat.remainingCents, currency, locale)} left`}
                                </div>
                              </>
                            )}
                          </div>
                        </div>

                        <BudgetProgressBar
                          spentCents={cat.spentCents}
                          limitCents={cat.effectiveLimitCents}
                        />
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>
          ))}

          {/* Income Summary Card */}
          {incomeGroups.length > 0 && (
            <Card className="overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-soft bg-surface-subtle/40 px-4 py-3 sm:px-5 sm:py-3.5">
                <h2 className="text-sm font-semibold text-ink">Income</h2>
                <span className="text-xs font-semibold tabular-nums text-sage">
                  {formatCents(budget?.summary.totalIncomeCents ?? 0, currency, locale)} received
                </span>
              </div>
              <div className="divide-y divide-border-soft">
                {incomeGroups.flatMap((g) => g.categories).map((cat) => (
                  <Link
                    key={cat.id}
                    to={buildTransactionsHref({ categoryId: cat.id, month })}
                    className="flex items-center justify-between gap-3 px-4 py-3 text-sm transition-colors hover:bg-surface-subtle/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sage sm:px-5"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: cat.color ?? DEFAULT_CATEGORY_COLOR }}
                      />
                      <span className="truncate text-ink">{cat.name}</span>
                    </div>
                    <span className="shrink-0 font-medium tabular-nums text-sage">
                      {formatCents(cat.spentCents, currency, locale, { showSign: true })}
                    </span>
                  </Link>
                ))}
              </div>
            </Card>
          )}
        </div>
      )}

      <CategoryModal
        open={catModalOpen}
        onClose={() => setCatModalOpen(false)}
        groups={rawGroups}
        category={editingCat}
        defaultGroupId={defaultGroupId}
      />

      <CategoryGroupModal
        open={groupModalOpen}
        onClose={() => setGroupModalOpen(false)}
        group={editingGroup}
      />
    </div>
  );
}
