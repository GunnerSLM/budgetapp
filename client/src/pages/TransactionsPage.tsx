import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ArrowLeftRight,
  Download,
  Plus,
  ReceiptText,
  Search,
  Split,
  Upload,
  X,
} from 'lucide-react';
import {
  centsToInputString,
  formatCents,
  formatDisplayDate,
  type TransactionDetail,
} from '@budgetapp/shared';
import {
  useAccounts,
  useCategories,
  useInfiniteTransactions,
  useSettings,
} from '../hooks/useApi';
import {
  applyTransactionMonthParam,
  clearTransactionDateRange,
  formatDateRangeChipLabel,
  parseTransactionDateRange,
} from '../lib/transactionFilters';
import { TransactionDrawer } from '../components/TransactionDrawer';
import { ImportModal } from '../components/ImportModal';
import { CategorySelect } from '../components/CategorySelect';
import { PageSkeleton } from '../components/Skeletons';
import { Badge, Button, Card, Input, QueryErrorState, Select } from '../components/ui';

function escapeCsvCell(val: string): string {
  if (/[",\r\n]/.test(val)) {
    return `"${val.replace(/"/g, '""')}"`;
  }
  return val;
}

function exportTransactionsToCsv(rows: TransactionDetail[], filename: string) {
  const header = ['Date', 'Account', 'Payee', 'Category', 'Amount', 'Type', 'Notes'];
  const lines = [
    header.join(','),
    ...rows.map((tx) => {
      const category = tx.isTransfer
        ? `Transfer${tx.transferPeerAccountName ? ` (${tx.transferPeerAccountName})` : ''}`
        : tx.splits.length >= 2
          ? tx.splits.map((s) => `${s.categoryName ?? 'Split'}: ${centsToInputString(s.amountCents)}`).join('; ')
          : tx.categoryName ?? 'Uncategorized';
      const type = tx.isTransfer ? 'Transfer' : tx.amountCents > 0 ? 'Income' : 'Expense';
      return [
        tx.date,
        tx.accountName ?? '',
        tx.payee,
        category,
        centsToInputString(tx.amountCents),
        type,
        tx.notes ?? '',
      ]
        .map(escapeCsvCell)
        .join(',');
    }),
  ];

  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function TransactionsPage({ onOpenQuickAdd }: { onOpenQuickAdd: () => void }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const month = searchParams.get('month') ?? '';
  const { startDate, endDate } = parseTransactionDateRange(searchParams);
  const accountId = searchParams.get('accountId') ?? '';
  const categoryId = searchParams.get('categoryId') ?? '';
  const uncategorizedOnly = searchParams.get('uncategorized') === '1';
  const transfersOnly = searchParams.get('transfers') === '1';
  const urlSearch = searchParams.get('search') ?? '';

  const [searchInput, setSearchInput] = useState(urlSearch);
  const [debouncedSearch, setDebouncedSearch] = useState(urlSearch);
  const [selectedTx, setSelectedTx] = useState<TransactionDetail | null>(null);
  const [importOpen, setImportOpen] = useState(false);

  const updateParam = (key: string, value: string | null) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (!value) next.delete(key);
        else next.set(key, value);
        return next;
      },
      { replace: true },
    );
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
        updateParam('search', trimmed || null);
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
    startDate: !month && startDate ? startDate : undefined,
    endDate: !month && endDate ? endDate : undefined,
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

  const groupedByDate = useMemo(() => {
    const map = new Map<string, TransactionDetail[]>();
    for (const tx of transactions) {
      const list = map.get(tx.date);
      if (list) list.push(tx);
      else map.set(tx.date, [tx]);
    }
    return Array.from(map.entries()).map(([date, items]) => ({ date, items }));
  }, [transactions]);

  const dateRangeChipLabel = !month ? formatDateRangeChipLabel(startDate, endDate, locale) : '';

  const hasFilters = Boolean(
    month ||
      startDate ||
      endDate ||
      accountId ||
      categoryId ||
      searchInput.trim() ||
      uncategorizedOnly ||
      transfersOnly,
  );

  const clearFilters = () => {
    setSearchInput('');
    setDebouncedSearch('');
    setSearchParams({}, { replace: true });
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
                exportTransactionsToCsv(
                  transactions,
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
            onChange={(e) => updateParam('accountId', e.target.value || null)}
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
            onChange={(e) => updateParam('categoryId', e.target.value || null)}
            className="min-h-[44px] min-w-0 sm:min-h-0"
            aria-label="Filter by category"
          />

          <Input
            type="month"
            value={month}
            onChange={(e) =>
              setSearchParams(
                (prev) => applyTransactionMonthParam(prev, e.target.value || null),
                { replace: true },
              )
            }
            className="min-h-[44px] min-w-0 sm:min-h-0"
            aria-label="Filter by month"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={uncategorizedOnly}
            onClick={() => {
              setSearchParams(
                (prev) => {
                  const next = new URLSearchParams(prev);
                  if (uncategorizedOnly) {
                    next.delete('uncategorized');
                  } else {
                    next.set('uncategorized', '1');
                    next.delete('transfers');
                  }
                  return next;
                },
                { replace: true },
              );
            }}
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
            onClick={() => {
              setSearchParams(
                (prev) => {
                  const next = new URLSearchParams(prev);
                  if (transfersOnly) {
                    next.delete('transfers');
                  } else {
                    next.set('transfers', '1');
                    next.delete('uncategorized');
                  }
                  return next;
                },
                { replace: true },
              );
            }}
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
              onClick={() =>
                setSearchParams((prev) => clearTransactionDateRange(prev), { replace: true })
              }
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
          {groupedByDate.map((group) => (
            <div key={group.date} className="space-y-2">
              <div className="px-1 text-xs font-semibold text-ink-muted">
                {formatDisplayDate(group.date, locale)}
              </div>
              <Card className="divide-y divide-border-soft overflow-hidden">
                {group.items.map((tx) => (
                  <button
                    key={tx.id}
                    type="button"
                    onClick={() => setSelectedTx(tx)}
                    className="flex min-h-[60px] w-full items-start justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-surface-subtle/50 cursor-pointer sm:min-h-0 sm:items-center sm:gap-4 sm:px-5"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="truncate text-sm font-medium text-ink">{tx.payee}</span>
                        {tx.notes && (
                          <span className="hidden truncate text-xs text-ink-muted sm:inline">
                            — {tx.notes}
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                        {tx.isTransfer ? (
                          <Badge tone="sage" className="max-w-full">
                            <ArrowLeftRight className="h-3 w-3 shrink-0" />
                            <span className="truncate">
                              Transfer{' '}
                              {tx.transferPeerAccountName
                                ? `↔ ${tx.transferPeerAccountName}`
                                : ''}
                            </span>
                          </Badge>
                        ) : tx.splits.length >= 2 ? (
                          <Badge tone="neutral">
                            <Split className="h-3 w-3 shrink-0" />
                            Split ({tx.splits.length})
                          </Badge>
                        ) : tx.categoryName ? (
                          <Badge tone="neutral" className="max-w-full">
                            <span className="truncate">{tx.categoryName}</span>
                          </Badge>
                        ) : (
                          <Badge tone="amber">Uncategorized</Badge>
                        )}
                        {tx.accountName && (
                          <span className="truncate text-xs text-ink-muted">{tx.accountName}</span>
                        )}
                      </div>
                    </div>

                    <div
                      className={`shrink-0 text-right text-sm font-semibold tabular-nums ${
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
        </div>
      )}

      <TransactionDrawer transaction={selectedTx} onClose={() => setSelectedTx(null)} />
      <ImportModal open={importOpen} onClose={() => setImportOpen(false)} />
    </div>
  );
}
