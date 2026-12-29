import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  Copy,
  Database,
  RefreshCw,
  Search,
  Table2,
} from 'lucide-react';
import type {
  DatabaseInspectorCellValue,
  DatabaseInspectorTableName,
} from '@budgetapp/shared';
import {
  useMe,
  useOwnerDatabaseOverview,
  useOwnerDatabaseTable,
  useSettings,
} from '../hooks/useApi';
import { Badge, Button, Card, Drawer, Input, QueryErrorState, Select } from '../components/ui';
import { PageSkeleton } from '../components/Skeletons';
import { useToast } from '../components/ToastProvider';
import {
  formatBytes,
  formatInspectorCell,
  parseInspectorSearchParams,
  serializeRowAsJson,
  type InspectorDisplayMode,
  type InspectorPageSize,
} from '../lib/databaseInspector';

export function DatabaseInspectorPage() {
  const { data: me, isLoading: meLoading } = useMe();
  const { data: settings } = useSettings();
  const [searchParams, setSearchParams] = useSearchParams();
  const { showToast } = useToast();

  const urlState = useMemo(() => parseInspectorSearchParams(searchParams), [searchParams]);
  const [searchInput, setSearchInput] = useState(urlState.search);
  const [selectedRow, setSelectedRow] = useState<Record<string, DatabaseInspectorCellValue> | null>(
    null,
  );

  const updateParams = useCallback(
    (patch: Record<string, string | null>) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [key, value] of Object.entries(patch)) {
            if (value === null || value === '') {
              next.delete(key);
            } else {
              next.set(key, value);
            }
          }
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  // Sync local search input when URL search changes externally (e.g. table switch / back button)
  useEffect(() => {
    setSearchInput(urlState.search);
  }, [urlState.search]);

  // Debounce search input into URL search params
  useEffect(() => {
    if (searchInput === urlState.search) return;
    const handle = window.setTimeout(() => {
      updateParams({ search: searchInput.trim() || null, page: '1' });
    }, 250);
    return () => window.clearTimeout(handle);
  }, [searchInput, urlState.search, updateParams]);

  const isOwner = me?.role === 'owner';

  const overviewQuery = useOwnerDatabaseOverview(isOwner);

  const tableQueryParams = useMemo(
    () => ({
      limit: urlState.pageSize,
      offset: (urlState.page - 1) * urlState.pageSize,
      sortBy: urlState.sortBy || undefined,
      sortDir: urlState.sortDir || undefined,
      memberId: urlState.memberId || undefined,
      search: urlState.search || undefined,
    }),
    [
      urlState.pageSize,
      urlState.page,
      urlState.sortBy,
      urlState.sortDir,
      urlState.memberId,
      urlState.search,
    ],
  );

  const tableQuery = useOwnerDatabaseTable(urlState.table, tableQueryParams, isOwner);

  if (meLoading) {
    return <PageSkeleton />;
  }

  if (!isOwner) {
    return <Navigate to="/" replace />;
  }

  const currencyCode = settings?.currencyCode ?? 'USD';
  const locale = settings?.locale ?? 'en-US';
  const overview = overviewQuery.data;
  const tableData = tableQuery.data;

  const handleSelectTable = (tableName: DatabaseInspectorTableName) => {
    setSelectedRow(null);
    updateParams({
      table: tableName,
      sortBy: null,
      sortDir: null,
      page: '1',
      search: null,
    });
  };

  const handleSort = (columnName: string) => {
    const activeSortBy = tableData?.sortBy ?? urlState.sortBy;
    const activeSortDir = tableData?.sortDir ?? (urlState.sortDir || 'asc');
    const nextDir: 'asc' | 'desc' =
      activeSortBy === columnName ? (activeSortDir === 'asc' ? 'desc' : 'asc') : 'asc';
    updateParams({
      sortBy: columnName,
      sortDir: nextDir,
      page: '1',
    });
  };

  const handleModeChange = (mode: InspectorDisplayMode) => {
    updateParams({ mode: mode === 'raw' ? null : mode });
  };

  const handleMemberChange = (memberId: string) => {
    setSelectedRow(null);
    updateParams({ memberId: memberId || null, page: '1' });
  };

  const handlePageSizeChange = (pageSize: InspectorPageSize) => {
    updateParams({ pageSize: String(pageSize), page: '1' });
  };

  const handlePageChange = (page: number) => {
    setSelectedRow(null);
    updateParams({ page: String(page) });
  };

  const handleRefresh = () => {
    overviewQuery.refetch();
    tableQuery.refetch();
  };

  const handleCopyRowJson = async () => {
    if (!selectedRow) return;
    try {
      await navigator.clipboard.writeText(serializeRowAsJson(selectedRow));
      showToast('Copied row JSON to clipboard.', 'success');
    } catch {
      showToast('Unable to copy to clipboard.');
    }
  };

  const totalRowsAcrossTables =
    overview?.tables.reduce((sum, t) => sum + t.rowCount, 0) ?? 0;

  const totalPages = tableData ? Math.max(1, Math.ceil(tableData.total / tableData.limit)) : 1;
  const startRow = tableData && tableData.total > 0 ? tableData.offset + 1 : 0;
  const endRow = tableData ? Math.min(tableData.offset + tableData.rows.length, tableData.total) : 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <Link
            to="/settings?tab=household"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-muted hover:text-ink mb-2"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Settings · Household
          </Link>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-tight text-ink">Database Inspector</h1>
            <Badge tone="sage">Read-only</Badge>
            <Badge tone="neutral">Owner</Badge>
          </div>
          <p className="mt-1 text-sm text-ink-muted">
            Inspect raw SQLite tables and metadata across the Household database.
          </p>
        </div>

        <Button
          variant="secondary"
          size="sm"
          onClick={handleRefresh}
          disabled={overviewQuery.isFetching || tableQuery.isFetching}
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${overviewQuery.isFetching || tableQuery.isFetching ? 'animate-spin' : ''}`}
          />
          Refresh
        </Button>
      </div>

      {/* Overview Error */}
      {overviewQuery.isError && (
        <QueryErrorState
          title="Unable to load database metadata"
          error={overviewQuery.error}
          onRetry={() => overviewQuery.refetch()}
        />
      )}

      {/* Database Metadata Summary */}
      {overview && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Card className="p-4">
              <p className="text-xs font-medium text-ink-muted">Database size</p>
              <p className="mt-1 text-lg font-semibold text-ink tabular-nums">
                {formatBytes(overview.databaseSizeBytes)}
              </p>
              <p className="mt-0.5 text-xs text-ink-muted font-mono">{overview.journalMode}</p>
            </Card>
            <Card className="p-4">
              <p className="text-xs font-medium text-ink-muted">Tables</p>
              <p className="mt-1 text-lg font-semibold text-ink tabular-nums">
                {overview.tables.length}
              </p>
              <p className="mt-0.5 text-xs text-ink-muted tabular-nums">
                {totalRowsAcrossTables.toLocaleString(locale)} total rows
              </p>
            </Card>
            <Card className="p-4">
              <p className="text-xs font-medium text-ink-muted">Migrations</p>
              <p className="mt-1 text-lg font-semibold text-ink tabular-nums">
                {overview.migrationsCount}
              </p>
              <p className="mt-0.5 text-xs text-ink-muted font-mono truncate">
                {overview.latestMigration
                  ? overview.latestMigration.hash.slice(0, 12)
                  : 'None applied'}
              </p>
            </Card>
            <Card className="p-4">
              <p className="text-xs font-medium text-ink-muted">Household Members</p>
              <p className="mt-1 text-lg font-semibold text-ink tabular-nums">
                {overview.members.length}
              </p>
              <p className="mt-0.5 text-xs text-ink-muted">
                {overview.members.filter((m) => m.isActive).length} active
              </p>
            </Card>
          </div>

          {overview.migrations.length > 0 && (
            <Card className="px-4 py-3">
              <details>
                <summary className="cursor-pointer select-none text-xs font-medium text-ink-muted hover:text-ink">
                  Applied Drizzle migrations ({overview.migrations.length})
                </summary>
                <ol className="mt-2.5 divide-y divide-border-soft border-t border-border-soft text-xs">
                  {overview.migrations.map((mig) => (
                    <li
                      key={mig.id}
                      className="flex flex-wrap items-center justify-between gap-2 py-1.5 font-mono"
                    >
                      <span className="text-ink">
                        #{mig.id} · {mig.hash}
                      </span>
                      <span className="text-ink-muted tabular-nums">
                        {new Date(mig.createdAt).toLocaleString(locale)}
                      </span>
                    </li>
                  ))}
                </ol>
              </details>
            </Card>
          )}
        </div>
      )}

      {/* Main layout: Table list + Grid */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[220px_minmax(0,1fr)]">
        {/* Table Picker */}
        <Card className="p-3 h-fit">
          <div className="flex items-center gap-2 px-2 pb-2 mb-1 border-b border-border-soft">
            <Database className="h-3.5 w-3.5 text-ink-muted" />
            <span className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
              Tables
            </span>
          </div>
          <nav aria-label="Database tables" className="flex flex-wrap gap-1 lg:flex-col">
            {(overview?.tables ?? []).map((t) => {
              const active = t.name === urlState.table;
              return (
                <button
                  key={t.name}
                  type="button"
                  onClick={() => handleSelectTable(t.name)}
                  aria-current={active ? 'page' : undefined}
                  className={`flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer lg:w-full ${
                    active
                      ? 'bg-sage-soft text-sage font-semibold'
                      : 'text-ink-muted hover:bg-surface-subtle hover:text-ink'
                  }`}
                >
                  <span className="flex items-center gap-1.5 font-mono truncate">
                    <Table2 className="h-3.5 w-3.5 shrink-0 opacity-75" />
                    <span className="truncate">{t.name}</span>
                  </span>
                  <span className="tabular-nums text-[11px] opacity-80 shrink-0">
                    {t.rowCount.toLocaleString(locale)}
                  </span>
                </button>
              );
            })}
          </nav>
        </Card>

        {/* Table Content */}
        <Card className="overflow-hidden flex flex-col">
          {/* Filter & Display Toolbar */}
          <div className="flex flex-col gap-3 border-b border-border-soft p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <h2 className="text-base font-semibold font-mono text-ink">{urlState.table}</h2>
                {tableData && (
                  <Badge tone="neutral" className="tabular-nums">
                    {tableData.total.toLocaleString(locale)} rows
                  </Badge>
                )}
              </div>

              {/* Raw / Readable Toggle */}
              <div
                role="group"
                aria-label="Cell display mode"
                className="inline-flex rounded-xl border border-border-soft bg-surface-subtle p-0.5"
              >
                {(['raw', 'readable'] as const).map((mode) => {
                  const active = urlState.mode === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => handleModeChange(mode)}
                      aria-pressed={active}
                      className={`rounded-lg px-3 py-1 text-xs font-medium capitalize transition-colors cursor-pointer ${
                        active
                          ? 'bg-surface text-ink shadow-xs'
                          : 'text-ink-muted hover:text-ink'
                      }`}
                    >
                      {mode}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[minmax(0,1fr)_200px_110px]">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" />
                <Input
                  type="search"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder={`Search text columns in ${urlState.table}...`}
                  aria-label="Search table rows"
                  className="pl-8"
                />
              </div>

              <Select
                value={urlState.memberId}
                onChange={(e) => handleMemberChange(e.target.value)}
                aria-label="Filter by Member"
              >
                <option value="">All Members</option>
                {(overview?.members ?? []).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.displayName} ({m.role})
                  </option>
                ))}
              </Select>

              <Select
                value={String(urlState.pageSize)}
                onChange={(e) =>
                  handlePageSizeChange(Number(e.target.value) as InspectorPageSize)
                }
                aria-label="Rows per page"
              >
                <option value="25">25 / page</option>
                <option value="50">50 / page</option>
                <option value="100">100 / page</option>
              </Select>
            </div>
          </div>

          {/* Table Query Error */}
          {tableQuery.isError && (
            <div className="p-4">
              <QueryErrorState
                title={`Unable to load rows from ${urlState.table}`}
                error={tableQuery.error}
                onRetry={() => tableQuery.refetch()}
              />
            </div>
          )}

          {/* Data Grid */}
          {!tableQuery.isError && tableData && (
            <>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-border-soft bg-surface-subtle/60">
                      {tableData.columns.map((col) => {
                        const isSorted = tableData.sortBy === col.name;
                        const SortIcon = isSorted
                          ? tableData.sortDir === 'asc'
                            ? ArrowUp
                            : ArrowDown
                          : ArrowUpDown;
                        return (
                          <th
                            key={col.name}
                            scope="col"
                            className="whitespace-nowrap px-3 py-2.5 font-mono font-semibold text-ink-muted"
                          >
                            <button
                              type="button"
                              onClick={() => handleSort(col.name)}
                              className="inline-flex items-center gap-1 hover:text-ink cursor-pointer"
                            >
                              <span>{col.name}</span>
                              <SortIcon
                                className={`h-3 w-3 ${isSorted ? 'text-sage' : 'opacity-40'}`}
                              />
                            </button>
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-soft">
                    {tableData.rows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={tableData.columns.length}
                          className="px-4 py-10 text-center text-sm text-ink-muted"
                        >
                          No rows match the current filter.
                        </td>
                      </tr>
                    ) : (
                      tableData.rows.map((row, idx) => {
                        const pkCol = tableData.columns.find((c) => c.primaryKey)?.name;
                        const rowKey = pkCol && row[pkCol] !== null ? String(row[pkCol]) : String(idx);
                        return (
                          <tr
                            key={rowKey}
                            onClick={() => setSelectedRow(row)}
                            className="hover:bg-surface-subtle/70 transition-colors cursor-pointer"
                          >
                            {tableData.columns.map((col) => {
                              const formatted = formatInspectorCell(row[col.name] ?? null, col, {
                                mode: urlState.mode,
                                currencyCode,
                                locale,
                                lookups: tableData.lookups,
                              });
                              return (
                                <td
                                  key={col.name}
                                  className={`max-w-[260px] truncate px-3 py-2 align-top ${
                                    formatted.isNumeric ? 'tabular-nums text-right' : ''
                                  } ${urlState.mode === 'raw' ? 'font-mono' : ''}`}
                                >
                                  {formatted.isNull ? (
                                    <span className="inline-block rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-ink-muted">
                                      NULL
                                    </span>
                                  ) : (
                                    <div>
                                      <span className="text-ink">{formatted.text}</span>
                                      {formatted.secondaryText && (
                                        <span className="block truncate font-mono text-[10px] text-ink-muted">
                                          {formatted.secondaryText}
                                        </span>
                                      )}
                                    </div>
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* Pagination Footer */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-soft px-4 py-3 text-xs text-ink-muted">
                <span className="tabular-nums">
                  {tableData.total === 0
                    ? '0 rows'
                    : `Showing ${startRow.toLocaleString(locale)}–${endRow.toLocaleString(locale)} of ${tableData.total.toLocaleString(locale)}`}
                </span>
                <div className="flex items-center gap-2">
                  <span className="tabular-nums">
                    Page {urlState.page} of {totalPages}
                  </span>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={urlState.page <= 1}
                    onClick={() => handlePageChange(urlState.page - 1)}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={urlState.page >= totalPages}
                    onClick={() => handlePageChange(urlState.page + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            </>
          )}
        </Card>
      </div>

      {/* Row Detail Drawer */}
      <Drawer
        open={selectedRow !== null}
        onClose={() => setSelectedRow(null)}
        title={`Row in ${urlState.table}`}
        subtitle="Read-only inspection of stored SQLite column values"
      >
        {selectedRow && tableData && (
          <div className="space-y-4">
            <div className="flex justify-end">
              <Button variant="secondary" size="sm" onClick={handleCopyRowJson}>
                <Copy className="h-3.5 w-3.5" />
                Copy row as JSON
              </Button>
            </div>

            <dl className="divide-y divide-border-soft rounded-xl border border-border-soft">
              {tableData.columns.map((col) => {
                const rawValue = selectedRow[col.name] ?? null;
                const readable = formatInspectorCell(rawValue, col, {
                  mode: 'readable',
                  currencyCode,
                  locale,
                  lookups: tableData.lookups,
                });
                const raw = formatInspectorCell(rawValue, col, {
                  mode: 'raw',
                  currencyCode,
                  locale,
                });

                return (
                  <div key={col.name} className="px-3.5 py-2.5">
                    <dt className="flex items-center justify-between gap-2 text-xs font-mono font-semibold text-ink-muted">
                      <span>{col.name}</span>
                      <span className="text-[10px] font-normal uppercase opacity-75">
                        {col.kind}
                        {col.primaryKey ? ' · PK' : ''}
                      </span>
                    </dt>
                    <dd className="mt-1 break-all font-mono text-xs text-ink">
                      {raw.isNull ? (
                        <span className="inline-block rounded bg-surface-subtle px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-ink-muted">
                          NULL
                        </span>
                      ) : (
                        <>
                          <div className={raw.isNumeric ? 'tabular-nums' : undefined}>
                            {raw.text}
                          </div>
                          {readable.text !== raw.text && (
                            <div
                              className={`mt-0.5 font-sans text-xs text-ink-muted ${
                                readable.isNumeric ? 'tabular-nums' : ''
                              }`}
                            >
                              {readable.text}
                            </div>
                          )}
                        </>
                      )}
                    </dd>
                  </div>
                );
              })}
            </dl>
          </div>
        )}
      </Drawer>
    </div>
  );
}
