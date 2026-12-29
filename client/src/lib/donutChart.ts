import { formatCents, type MonthlyBudgetGroup } from '@budgetapp/shared';
import { buildTransactionsHref } from './transactionFilters';

export const OTHER_SLICE_KEY = '__other__';
export const UNCATEGORIZED_SLICE_KEY = '__uncategorized__';
const DEFAULT_MAX_RING_SLICES = 7;

export const DEFAULT_CATEGORY_COLOR = '#3D7A5A';
const OTHER_SLICE_COLOR = '#8C857B';

export interface DonutBreakdownItem {
  key: string;
  label: string;
  sublabel?: string;
  color: string;
  amountCents: number;
  sharePct: number;
  drilldownHref?: string;
}

export interface DonutRingSlice {
  key: string;
  label: string;
  color: string;
  amountCents: number;
  sharePct: number;
  isOther: boolean;
  memberKeys: string[];
}

function roundSharePct(amountCents: number, totalCents: number): number {
  return totalCents > 0 ? Math.round((amountCents / totalCents) * 1000) / 10 : 0;
}

export function buildDonutRingSlices(
  items: readonly DonutBreakdownItem[],
  maxSlices = DEFAULT_MAX_RING_SLICES,
): DonutRingSlice[] {
  const positive = items
    .filter((item) => item.amountCents > 0)
    .sort((a, b) => {
      const diff = b.amountCents - a.amountCents;
      return diff !== 0 ? diff : a.label.localeCompare(b.label);
    });

  if (positive.length === 0) return [];

  const totalCents = positive.reduce((sum, item) => sum + item.amountCents, 0);

  if (positive.length <= maxSlices) {
    return positive.map((item) => ({
      key: item.key,
      label: item.label,
      color: item.color,
      amountCents: item.amountCents,
      sharePct: roundSharePct(item.amountCents, totalCents),
      isOther: false,
      memberKeys: [item.key],
    }));
  }

  const head = positive.slice(0, maxSlices);
  const tail = positive.slice(maxSlices);
  const tailCents = tail.reduce((sum, item) => sum + item.amountCents, 0);

  const slices: DonutRingSlice[] = head.map((item) => ({
    key: item.key,
    label: item.label,
    color: item.color,
    amountCents: item.amountCents,
    sharePct: roundSharePct(item.amountCents, totalCents),
    isOther: false,
    memberKeys: [item.key],
  }));

  slices.push({
    key: OTHER_SLICE_KEY,
    label: 'Other',
    color: OTHER_SLICE_COLOR,
    amountCents: tailCents,
    sharePct: roundSharePct(tailCents, totalCents),
    isOther: true,
    memberKeys: tail.map((item) => item.key),
  });

  return slices;
}

export function buildBudgetAllocationItems(
  groups: readonly MonthlyBudgetGroup[],
  month: string,
): DonutBreakdownItem[] {
  const raw = groups
    .filter((group) => group.kind === 'expense')
    .flatMap((group) =>
      group.categories
        .filter((cat) => cat.effectiveLimitCents > 0)
        .map((cat) => ({
          key: cat.id,
          label: cat.name,
          sublabel: group.name,
          color: cat.color ?? DEFAULT_CATEGORY_COLOR,
          amountCents: cat.effectiveLimitCents,
          drilldownHref: buildTransactionsHref({ categoryId: cat.id, month }),
        })),
    )
    .sort((a, b) => {
      const diff = b.amountCents - a.amountCents;
      return diff !== 0 ? diff : a.label.localeCompare(b.label);
    });

  const totalCents = raw.reduce((sum, item) => sum + item.amountCents, 0);

  return raw.map((item) => ({
    ...item,
    sharePct: roundSharePct(item.amountCents, totalCents),
  }));
}

export function getNetRefundReconciliationDiffCents(
  breakdownTotalCents: number,
  netTotalSpentCents: number,
): number {
  return breakdownTotalCents > netTotalSpentCents ? breakdownTotalCents - netTotalSpentCents : 0;
}

export function formatNetRefundFootnote(
  items: ReadonlyArray<Pick<DonutBreakdownItem, 'amountCents'>>,
  netTotalSpentCents: number,
  currency: string,
  locale: string,
): string | undefined {
  const breakdownTotalCents = items.reduce((sum, item) => sum + item.amountCents, 0);
  const diffCents = getNetRefundReconciliationDiffCents(breakdownTotalCents, netTotalSpentCents);
  if (diffCents <= 0) return undefined;
  return `Net refunds of ${formatCents(diffCents, currency, locale)} in other categories reduce net Total Spent.`;
}
