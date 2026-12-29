import type {
  TrendsAccountCashflowItem,
  TrendsMonthlyPoint,
  TrendsResponse,
} from '@budgetapp/shared';

export type AccountOverlayMetric = 'income' | 'expenses' | 'net';

export type TrendsCardView =
  | 'cashflow'
  | 'income-by-account'
  | 'expenses-by-account'
  | 'net-by-account';

export interface TrendsUrlState {
  windowMonths: 6 | 12;
  view: TrendsCardView;
  accountId: string | null;
}

export interface TrendsChartLayout {
  yAxisWidth: number;
  tickFontSize: number;
  xAxisMinTickGap: number;
  maxBarSize: number;
  cartesianMargin: { top: number; right: number; left: number; bottom: number };
}

interface TrendsAccountSeriesItem extends TrendsAccountCashflowItem {
  label: string;
}

export interface AccountOverlayChartRow {
  month: string;
  label: string;
  [accountId: string]: number | string;
}

interface AccountOverlayTooltipRow {
  accountId: string;
  label: string;
  color: string;
  amountCents: number;
}

interface AccountOverlayTooltipData {
  rows: AccountOverlayTooltipRow[];
  totalCents: number;
}

interface TrendsCashflowModeViewModel {
  mode: 'cashflow';
  subtitle: string;
  accounts: TrendsAccountSeriesItem[];
  selectedAccount: TrendsAccountSeriesItem | null;
  chartData: Array<TrendsMonthlyPoint & { label: string }>;
}

export interface TrendsOverlayModeViewModel {
  mode: 'overlay';
  metric: AccountOverlayMetric;
  subtitle: string;
  accounts: TrendsAccountSeriesItem[];
  visibleAccounts: TrendsAccountSeriesItem[];
  hiddenAccountIds: ReadonlySet<string>;
  hasHiddenAccounts: boolean;
  chartData: AccountOverlayChartRow[];
  getTooltipData: (month: string) => AccountOverlayTooltipData;
}

export type TrendsCashflowViewModel = TrendsCashflowModeViewModel | TrendsOverlayModeViewModel;

export function getTrendsChartLayout({
  isCompact,
  windowMonths,
}: {
  isCompact: boolean;
  windowMonths: 6 | 12;
}): TrendsChartLayout {
  if (!isCompact) {
    return {
      yAxisWidth: 64,
      tickFontSize: 12,
      xAxisMinTickGap: 12,
      maxBarSize: 28,
      cartesianMargin: { top: 8, right: 8, left: 0, bottom: 0 },
    };
  }

  return {
    yAxisWidth: 50,
    tickFontSize: 11,
    xAxisMinTickGap: windowMonths === 12 ? 24 : 16,
    maxBarSize: windowMonths === 12 ? 12 : 20,
    cartesianMargin: { top: 8, right: 6, left: -6, bottom: 0 },
  };
}

export function formatShortMonth(yearMonth: string, locale: string, includeYear = false): string {
  const [y, m] = yearMonth.split('-').map(Number);
  if (!y || !m) return yearMonth;
  const date = new Date(y, m - 1, 1);
  return new Intl.DateTimeFormat(locale, {
    month: 'short',
    ...(includeYear ? { year: '2-digit' } : {}),
  }).format(date);
}

export function formatCompactAxis(cents: number, currency: string, locale: string): string {
  const value = cents / 100;
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    notation: Math.abs(value) >= 1000 ? 'compact' : 'standard',
    maximumFractionDigits: Math.abs(value) >= 1000 ? 1 : 0,
  }).format(value);
}

function parseViewParam(value: string | null): TrendsCardView {
  switch (value) {
    case 'income-by-account':
    case 'expenses-by-account':
    case 'net-by-account':
      return value;
    default:
      return 'cashflow';
  }
}

function parseAccountParam(value: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function parseTrendsUrlState(searchParams: URLSearchParams): TrendsUrlState {
  return {
    windowMonths: searchParams.get('months') === '12' ? 12 : 6,
    view: parseViewParam(searchParams.get('view')),
    accountId: parseAccountParam(searchParams.get('account')),
  };
}

export function updateTrendsUrlParams(
  prev: URLSearchParams,
  patch: Partial<TrendsUrlState>,
): URLSearchParams {
  const next = new URLSearchParams(prev);

  if (patch.windowMonths !== undefined) {
    next.set('months', String(patch.windowMonths));
  }

  if (patch.view !== undefined) {
    if (patch.view === 'cashflow') {
      next.delete('view');
    } else {
      next.set('view', patch.view);
    }
  }

  if (patch.accountId !== undefined) {
    const cleaned = parseAccountParam(patch.accountId);
    if (cleaned) {
      next.set('account', cleaned);
    } else {
      next.delete('account');
    }
  }

  return next;
}

function getOverlayMetricFromView(view: TrendsCardView): AccountOverlayMetric | null {
  switch (view) {
    case 'income-by-account':
      return 'income';
    case 'expenses-by-account':
      return 'expenses';
    case 'net-by-account':
      return 'net';
    default:
      return null;
  }
}

function formatAccountSeriesLabel(accountName: string, isArchived: boolean): string {
  return isArchived ? `${accountName} (Archived)` : accountName;
}

function toSeriesItem(acc: TrendsAccountCashflowItem): TrendsAccountSeriesItem {
  return {
    ...acc,
    label: formatAccountSeriesLabel(acc.accountName, acc.isArchived),
  };
}

function getMetricPointCents(point: TrendsMonthlyPoint, metric: AccountOverlayMetric): number {
  switch (metric) {
    case 'income':
      return point.incomeCents;
    case 'expenses':
      return point.spentCents;
    case 'net':
      return point.netCents;
  }
}

function getAccountsForOverlayMetric(
  accounts: readonly TrendsAccountSeriesItem[],
  metric: AccountOverlayMetric,
): TrendsAccountSeriesItem[] {
  const active = accounts.filter((acc) =>
    acc.monthlySeries.some((pt) => getMetricPointCents(pt, metric) !== 0),
  );
  return [...active].sort((a, b) => {
    const diff =
      metric === 'income'
        ? b.totalIncomeCents - a.totalIncomeCents
        : metric === 'expenses'
          ? b.totalSpentCents - a.totalSpentCents
          : Math.abs(b.netSavingsCents) - Math.abs(a.netSavingsCents);
    if (diff !== 0) return diff;
    const nameDiff = a.accountName.localeCompare(b.accountName);
    if (nameDiff !== 0) return nameDiff;
    return a.accountId.localeCompare(b.accountId);
  });
}

function pruneHiddenAccountIds(
  hiddenAccountIds: ReadonlySet<string>,
  accounts: readonly TrendsAccountSeriesItem[],
): Set<string> {
  if (hiddenAccountIds.size === 0) return new Set();
  const presentIds = new Set(accounts.map((acc) => acc.accountId));
  const next = new Set<string>();
  for (const id of hiddenAccountIds) {
    if (presentIds.has(id)) {
      next.add(id);
    }
  }
  return next;
}

function buildOverlayChartData(
  months: ReadonlyArray<Pick<TrendsMonthlyPoint, 'month'>>,
  accounts: readonly TrendsAccountSeriesItem[],
  metric: AccountOverlayMetric,
  locale: string,
  spansMultipleYears: boolean,
): AccountOverlayChartRow[] {
  const monthLookups = accounts.map((acc) => ({
    accountId: acc.accountId,
    byMonth: new Map(acc.monthlySeries.map((pt) => [pt.month, getMetricPointCents(pt, metric)])),
  }));

  return months.map(({ month }) => {
    const row: AccountOverlayChartRow = {
      month,
      label: formatShortMonth(month, locale, spansMultipleYears),
    };
    for (const entry of monthLookups) {
      row[entry.accountId] = entry.byMonth.get(month) ?? 0;
    }
    return row;
  });
}

function buildOverlayTooltipData(
  accounts: readonly TrendsAccountSeriesItem[],
  month: string,
  metric: AccountOverlayMetric,
): AccountOverlayTooltipData {
  let totalCents = 0;
  const rows: AccountOverlayTooltipRow[] = accounts.map((acc) => {
    const point = acc.monthlySeries.find((pt) => pt.month === month);
    const amountCents = point ? getMetricPointCents(point, metric) : 0;
    totalCents += amountCents;
    return {
      accountId: acc.accountId,
      label: acc.label,
      color: acc.color,
      amountCents,
    };
  });
  return { rows, totalCents };
}

function overlaySubtitle(metric: AccountOverlayMetric): string {
  switch (metric) {
    case 'income':
      return 'Monthly income overlaid by Account (transfers excluded)';
    case 'expenses':
      return 'Monthly expenses overlaid by Account (transfers excluded)';
    case 'net':
      return 'Monthly net cashflow overlaid by Account (transfers excluded)';
  }
}

export function buildTrendsCashflowViewModel({
  trends,
  view,
  accountId,
  hiddenAccountIds,
  locale,
}: {
  trends: TrendsResponse;
  view: TrendsCardView;
  accountId: string | null;
  hiddenAccountIds: ReadonlySet<string>;
  locale: string;
}): TrendsCashflowViewModel {
  const spansMultipleYears = trends.startMonth.slice(0, 4) !== trends.endMonth.slice(0, 4);
  const allAccounts = trends.cashflowByAccount.map(toSeriesItem);
  const overlayMetric = getOverlayMetricFromView(view);

  if (!overlayMetric) {
    const selectedAccount = accountId
      ? (allAccounts.find((acc) => acc.accountId === accountId) ?? null)
      : null;
    const series = selectedAccount ? selectedAccount.monthlySeries : trends.monthlyCashflow;

    return {
      mode: 'cashflow',
      subtitle: selectedAccount
        ? `${selectedAccount.label} · Income vs. expenses with net monthly savings (transfers excluded)`
        : 'Income vs. expenses with net monthly savings',
      accounts: allAccounts,
      selectedAccount,
      chartData: series.map((p) => ({
        ...p,
        label: formatShortMonth(p.month, locale, spansMultipleYears),
      })),
    };
  }

  const metricAccounts = getAccountsForOverlayMetric(allAccounts, overlayMetric);
  const prunedHidden = pruneHiddenAccountIds(hiddenAccountIds, metricAccounts);
  const visibleAccounts =
    prunedHidden.size === 0
      ? [...metricAccounts]
      : metricAccounts.filter((acc) => !prunedHidden.has(acc.accountId));
  const chartData = buildOverlayChartData(
    trends.monthlyCashflow,
    visibleAccounts,
    overlayMetric,
    locale,
    spansMultipleYears,
  );

  return {
    mode: 'overlay',
    metric: overlayMetric,
    subtitle: overlaySubtitle(overlayMetric),
    accounts: metricAccounts,
    visibleAccounts,
    hiddenAccountIds: prunedHidden,
    hasHiddenAccounts: visibleAccounts.length < metricAccounts.length,
    chartData,
    getTooltipData: (month: string) =>
      buildOverlayTooltipData(visibleAccounts, month, overlayMetric),
  };
}
