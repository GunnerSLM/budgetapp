import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  CheckSquare,
  Download,
  Plus,
  ReceiptText,
  Search,
  Upload,
  X,
} from 'lucide-react';
import {
  formatDisplayDate,
  type TransactionDetail,
} from '@budgetapp/shared';
import {
  useAccounts,
  useBulkTransactions,
  useCategories,
  useInfiniteTransactions,
  useSettings,
  useUpdateTransaction,
} from '../hooks/useApi';
import {
  clearTransactionFilters,
  formatDateRangeChipLabel,
  groupTransactionsByDate,
  parseTransactionFilters,
  serializeTransactionsCsv,
  updateTransactionFilterParams,
} from '../lib/transactionFilters';
import {
  formatBulkDeleteConfirmMessage,
  pruneSelectionToLoaded,
  runBulkCategorizeAction,
  runBulkChangeAccountAction,
  runBulkDeleteAction,
  summarizeBulkSelection,
  toggleSelectAllLoaded,
  toggleTransactionSelection,
} from '../lib/bulkTransactions';
import { runInlineCategorize } from '../lib/transactionActions';
import { triggerBrowserDownload } from '../lib/browserDownload';
import { BulkActionBar, type BulkPopoverKind } from '../components/BulkActionBar';
import { TransactionDrawer } from '../components/TransactionDrawer';
import { TransactionRow } from '../components/TransactionRow';
import { useToast } from '../components/ToastProvider';
import { ImportModal } from '../components/ImportModal';
import { CategorySelect } from '../components/CategorySelect';
import { PageSkeleton } from '../components/Skeletons';
import { Button, Card, ConfirmDialog, Input, QueryErrorState, Select } from '../components/ui';

function downloadCsvFile(csv: string, filename: string) {
  triggerBrowserDownload(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), filename);
}

export function TransactionsPage({ onOpenQuickAdd }: { onOpenQuickAdd: () => void }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = useMemo(() => parseTransactionFilters(searchParams), [searchParams]);
  const {
    month,
    startDate,
    endDate,
    accountId,
    categoryId,
    uncategorizedOnly,
    transfersOnly,
    search: urlSearch,
  } = filters;

  const [searchInput, setSearchInput] = useState(urlSearch);
  const [debouncedSearch, setDebouncedSearch] = useState(urlSearch);
  const [selectedTx, setSelectedTx] = useState<TransactionDetail | null>(null);
  const [openPickerTxId, setOpenPickerTxId] = useState<string | null>(null);
  const [categorizingTxId, setCategorizingTxId] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [mobileSelectMode, setMobileSelectMode] = useState(false);
  const [activeBulkPopover, setActiveBulkPopover] = useState<BulkPopoverKind>(null);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const selectAllRef = useRef<HTMLInputElement | null>(null);

  const updateTx = useUpdateTransaction();
  const bulkTx = useBulkTransactions();
  const { showToast } = useToast();

  const handleOpenDrawer = (tx: TransactionDetail) => {
    setOpenPickerTxId(null);
    setSelectedTx(tx);
  };

  const handleInlineCategorize = async (
    tx: TransactionDetail,
    nextCategoryId: string | null,
    nextCategoryName: string | null,
  ) => {
    setOpenPickerTxId(null);
    setCategorizingTxId(tx.id);
    try {
      await runInlineCategorize(
        {
          transaction: tx,
          categoryId: nextCategoryId,
          categoryName: nextCategoryName,
        },
        {
          updateTransaction: (args) => updateTx.mutateAsync(args),
          showToast,
        },
      );
    } finally {
      setCategorizingTxId((current) => (current === tx.id ? null : current));
    }
  };

  const patchFilters = (patch: Parameters<typeof updateTransactionFilterParams>[1]) => {
    setSearchParams((prev) => updateTransactionFilterParams(prev, patch), { replace: true });
  };

  // Sync local search input when URL changes externally (e.g. Clear filters or back/forward)
  useEffect(() => {
    setSearchInput(urlSearch);
    setDebouncedSearch(urlSearch);
  }, [urlSearch]);

  // Debounce search input (250ms) before querying API and updating URL
  useEffect(() => {
    const trimmed = searchInput.trim();
    const timer = window.setTimeout(() => {
      setDebouncedSearch(trimmed);
      if (trimmed !== urlSearch) {
        patchFilters({ search: trimmed || null });
      }
    }, 250);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchInput]);

  const { data: accounts = [] } = useAccounts(true);
  const { data: categoryGroups = [] } = useCategories(false);
  const { data: settings } = useSettings();
  const {
    data,
    isLoading,
    isError,
    error,
    refetch,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
  } = useInfiniteTransactions({
    month: month || undefined,
    startDate: startDate || undefined,
    endDate: endDate || undefined,
    accountId: accountId || undefined,
    categoryId: categoryId || undefined,
    search: debouncedSearch || undefined,
    uncategorizedOnly,
    transfersOnly,
  });

  const currency = settings?.currencyCode ?? 'USD';
  const locale = settings?.locale ?? 'en-US';
  const transactions = useMemo(
    () => data?.pages.flatMap((p) => p.transactions) ?? [],
    [data],
  );
  const totalCount = data?.pages[0]?.total ?? 0;

  const groupedByDate = useMemo(() => groupTransactionsByDate(transactions), [transactions]);
  const bulkSummary = useMemo(
    () => summarizeBulkSelection(transactions, selectedIds),
    [transactions, selectedIds],
  );

  // Keep selection strictly scoped to currently loaded rows
  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const pruned = pruneSelectionToLoaded(prev, transactions);
      return pruned.size === prev.size ? prev : pruned;
    });
  }, [transactions]);

  // Sync indeterminate state on the desktop Select All checkbox
  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = bulkSummary.someLoadedSelected;
    }
  }, [bulkSummary.someLoadedSelected]);

  const clearSelection = () => {
    setSelectedIds(new Set());
    setActiveBulkPopover(null);
    setBulkDeleteOpen(false);
  };

  const handleToggleSelectRow = (txId: string) => {
    setSelectedIds((prev) => toggleTransactionSelection(prev, txId));
  };

  const handleToggleSelectAllLoaded = () => {
    setSelectedIds((prev) => toggleSelectAllLoaded(prev, transactions));
  };

  const handleToggleMobileSelectMode = () => {
    setMobileSelectMode((prev) => {
      if (prev) {
        clearSelection();
      }
      return !prev;
    });
  };

  const handleBulkCategorize = async (
    nextCategoryId: string | null,
    nextCategoryName: string | null,
  ) => {
    setActiveBulkPopover(null);
    await runBulkCategorizeAction(
      {
        transactionIds: bulkSummary.selectedIds,
        categoryId: nextCategoryId,
        categoryName: nextCategoryName,
      },
      {
        bulkMutate: (input) => bulkTx.mutateAsync(input),
        showToast,
        onSuccess: clearSelection,
      },
    );
  };

  const handleBulkChangeAccount = async (targetAccountId: string, targetAccountName: string) => {
    setActiveBulkPopover(null);
    await runBulkChangeAccountAction(
      {
        transactionIds: bulkSummary.selectedIds,
        accountId: targetAccountId,
        accountName: targetAccountName,
      },
      {
        bulkMutate: (input) => bulkTx.mutateAsync(input),
        showToast,
        onSuccess: clearSelection,
      },
    );
  };

  const handleConfirmBulkDelete = async () => {
    await runBulkDeleteAction(
      {
        transactionIds: bulkSummary.selectedIds,
      },
      {
        bulkMutate: (input) => bulkTx.mutateAsync(input),
        showToast,
        onSuccess: clearSelection,
      },
    );
  };

  const dateRangeChipLabel = formatDateRangeChipLabel(startDate, endDate, locale);

  const hasFilters = filters.hasActiveFilters || Boolean(searchInput.trim());

  const clearFilters = () => {
    setSearchInput('');
    setDebouncedSearch('');
    setSearchParams((prev) => clearTransactionFilters(prev), { replace: true });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Transactions</h1>
          <p className="text-sm text-ink-muted mt-0.5 tabular-nums">
            {data
              ? `${totalCount} transaction${totalCount === 1 ? '' : 's'}`
              : 'Your personal ledger'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {transactions.length > 0 && (
            <Button
              variant="secondary"
              className="min-h-[44px] flex-1 whitespace-nowrap sm:min-h-0 sm:flex-initial"
              onClick={() =>
                downloadCsvFile(
                  serializeTransactionsCsv(transactions),
                  `budgetapp-transactions${month ? `-${month}` : ''}.csv`,
                )
              }
            >
              <Download className="h-4 w-4" />
              Export CSV
            </Button>
          )}
          <Button
            variant="secondary"
            className="min-h-[44px] flex-1 whitespace-nowrap sm:min-h-0 sm:flex-initial"
            onClick={() => setImportOpen(true)}
          >
            <Upload className="h-4 w-4" />
            Import CSV / OFX
          </Button>
          <Button
            className="min-h-[44px] w-full sm:min-h-0 sm:w-auto"
            onClick={onOpenQuickAdd}
          >
            <Plus className="h-4 w-4" />
            Add Transaction
          </Button>
        </div>
      </div>

      {/* Filter bar */}
      <Card className="p-3.5 sm:p-4 space-y-3">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 sm:gap-3 lg:grid-cols-[1.5fr_1fr_1fr_150px]">
          <div className="relative min-w-0">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
            <Input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search payee or notes..."
              className="min-h-[44px] pl-9 sm:min-h-0"
              aria-label="Search payee or notes"
            />
          </div>

          <Select
            value={accountId}
            onChange={(e) => patchFilters({ accountId: e.target.value || null })}
            className="min-h-[44px] min-w-0 sm:min-h-0"
            aria-label="Filter by account"
          >
            <option value="">All accounts</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </Select>

          <CategorySelect
            groups={categoryGroups}
            emptyLabel="All categories"
            value={categoryId}
            onChange={(e) => patchFilters({ categoryId: e.target.value || null })}
            className="min-h-[44px] min-w-0 sm:min-h-0"
            aria-label="Filter by category"
          />

          <Input
            type="month"
            value={month}
            onChange={(e) => patchFilters({ month: e.target.value || null })}
            className="min-h-[44px] min-w-0 sm:min-h-0"
            aria-label="Filter by month"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={uncategorizedOnly}
            onClick={() => patchFilters({ uncategorizedOnly: !uncategorizedOnly })}
            className={`inline-flex min-h-[44px] items-center rounded-full px-3.5 py-2 text-xs font-medium transition-colors cursor-pointer sm:min-h-0 sm:px-3 sm:py-1 ${
              uncategorizedOnly
                ? 'bg-amber-soft text-amber'
                : 'bg-surface-subtle text-ink-muted hover:text-ink'
            }`}
          >
            Uncategorized
          </button>
          <button
            type="button"
            aria-pressed={transfersOnly}
            onClick={() => patchFilters({ transfersOnly: !transfersOnly })}
            className={`inline-flex min-h-[44px] items-center rounded-full px-3.5 py-2 text-xs font-medium transition-colors cursor-pointer sm:min-h-0 sm:px-3 sm:py-1 ${
              transfersOnly
                ? 'bg-sage-soft text-sage'
                : 'bg-surface-subtle text-ink-muted hover:text-ink'
            }`}
          >
            Transfers
          </button>

          {dateRangeChipLabel && (
            <button
              type="button"
              onClick={() => patchFilters({ startDate: null, endDate: null })}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-sage-soft px-3.5 py-2 text-xs font-medium text-sage transition-colors hover:opacity-85 cursor-pointer sm:min-h-0 sm:px-3 sm:py-1"
              aria-label={`Clear date range filter ${dateRangeChipLabel}`}
            >
              <span>{dateRangeChipLabel}</span>
              <X className="h-3 w-3" />
            </button>
          )}

          {hasFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="ml-auto inline-flex min-h-[44px] items-center gap-1 px-2 text-xs font-medium text-ink-muted hover:text-ink cursor-pointer sm:min-h-0 sm:px-0"
            >
              <X className="h-3.5 w-3.5" />
              Clear filters
            </button>
          )}
        </div>
      </Card>

      {/* Transaction list */}
      {isError ? (
        <QueryErrorState
          title="Could not load transactions"
          error={error}
          onRetry={() => refetch()}
        />
      ) : isLoading ? (
        <PageSkeleton cards={0} rows={6} />
      ) : groupedByDate.length === 0 ? (
        <Card className="p-10 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-surface-subtle text-ink-muted mb-3">
            <ReceiptText className="h-6 w-6" />
          </div>
          <h2 className="text-base font-semibold text-ink">
            {hasFilters ? 'No matching transactions' : 'No transactions yet'}
          </h2>
          <p className="text-sm text-ink-muted mt-1 max-w-sm mx-auto">
            {hasFilters
              ? 'Try adjusting or clearing your filters.'
              : 'Press N or click Add Transaction to record your first expense, income, or transfer.'}
          </p>
          {!hasFilters && (
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              <Button onClick={onOpenQuickAdd}>
                <Plus className="h-4 w-4" />
                Add Transaction
              </Button>
              <Button variant="secondary" onClick={() => setImportOpen(true)}>
                <Upload className="h-4 w-4" />
                Import CSV / OFX
              </Button>
            </div>
          )}
        </Card>
      ) : (
        <div className="space-y-4">
          {/* Bulk selection controls */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <label className="hidden sm:inline-flex items-center gap-2 text-xs font-medium text-ink-muted hover:text-ink cursor-pointer select-none">
              <input
                ref={selectAllRef}
                type="checkbox"
                checked={bulkSummary.allLoadedSelected}
                onChange={handleToggleSelectAllLoaded}
                aria-label={`Select all ${transactions.length} loaded`}
                className="h-4 w-4 rounded border-border-soft accent-sage cursor-pointer"
              />
              <span className="tabular-nums">Select all {transactions.length} loaded</span>
            </label>

            <div className="flex w-full items-center justify-between gap-2 sm:hidden">
              <button
                type="button"
                aria-pressed={mobileSelectMode}
                onClick={handleToggleMobileSelectMode}
                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  mobileSelectMode
                    ? 'bg-sage-soft text-sage'
                    : 'border border-border-soft bg-surface text-ink-muted hover:text-ink'
                }`}
              >
                <CheckSquare className="h-3.5 w-3.5" />
                {mobileSelectMode ? 'Done' : 'Select'}
              </button>

              {mobileSelectMode && (
                <button
                  type="button"
                  onClick={handleToggleSelectAllLoaded}
                  className="inline-flex min-h-[36px] items-center rounded-xl px-2.5 py-1.5 text-xs font-medium text-sage hover:bg-sage-soft/50 cursor-pointer tabular-nums"
                >
                  {bulkSummary.allLoadedSelected
                    ? 'Clear loaded'
                    : `Select all ${transactions.length} loaded`}
                </button>
              )}
            </div>
          </div>

          {groupedByDate.map((group) => (
            <div key={group.date} className="space-y-2">
              <div className="px-1 text-xs font-semibold text-ink-muted">
                {formatDisplayDate(group.date, locale)}
              </div>
              <Card className="divide-y divide-border-soft">
                {group.items.map((tx) => (
                  <TransactionRow
                    key={tx.id}
                    transaction={tx}
                    categoryGroups={categoryGroups}
                    currency={currency}
                    locale={locale}
                    isPickerOpen={openPickerTxId === tx.id}
                    isCategorizing={categorizingTxId === tx.id}
                    isSelected={selectedIds.has(tx.id)}
                    showMobileCheckbox={mobileSelectMode}
                    onToggleSelect={handleToggleSelectRow}
                    onOpenDrawer={handleOpenDrawer}
                    onTogglePicker={(txId) =>
                      setOpenPickerTxId((current) => (current === txId ? null : txId))
                    }
                    onClosePicker={() => setOpenPickerTxId(null)}
                    onSelectCategory={handleInlineCategorize}
                  />
                ))}
              </Card>
            </div>
          ))}

          {hasNextPage && (
            <div className="flex flex-col items-center gap-2 pt-2">
              <p className="text-xs text-ink-muted tabular-nums">
                Showing {transactions.length} of {totalCount} transactions
              </p>
              <Button
                variant="secondary"
                className="min-h-[44px] w-full sm:min-h-0 sm:w-auto"
                onClick={() => fetchNextPage()}
                disabled={isFetchingNextPage}
              >
                {isFetchingNextPage ? 'Loading more...' : 'Load more'}
              </Button>
            </div>
          )}

          <BulkActionBar
            summary={bulkSummary}
            accounts={accounts}
            categoryGroups={categoryGroups}
            activePopover={activeBulkPopover}
            isPending={bulkTx.isPending}
            onTogglePopover={(kind) =>
              setActiveBulkPopover((current) => (current === kind ? null : kind))
            }
            onClosePopover={() => setActiveBulkPopover(null)}
            onClearSelection={clearSelection}
            onBulkCategorize={handleBulkCategorize}
            onBulkChangeAccount={handleBulkChangeAccount}
            onRequestDelete={() => {
              setActiveBulkPopover(null);
              setBulkDeleteOpen(true);
            }}
          />
        </div>
      )}

      <ConfirmDialog
        open={bulkDeleteOpen}
        onClose={() => setBulkDeleteOpen(false)}
        onConfirm={handleConfirmBulkDelete}
        title="Delete selected transactions"
        message={formatBulkDeleteConfirmMessage(
          bulkSummary.selectedCount,
          bulkSummary.pairedTransferPeerCount,
        )}
        confirmLabel={`Delete (${bulkSummary.selectedCount + bulkSummary.pairedTransferPeerCount})`}
        isPending={bulkTx.isPending}
      />

      <TransactionDrawer transaction={selectedTx} onClose={() => setSelectedTx(null)} />
      <ImportModal open={importOpen} onClose={() => setImportOpen(false)} />
    </div>
  );
}
