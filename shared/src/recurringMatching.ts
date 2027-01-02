import type { RecurringCadence, RecurringItemDetail } from './schemas.js';

export type MatchableRecurringItem = Pick<
  RecurringItemDetail,
  | 'id'
  | 'name'
  | 'payeePattern'
  | 'accountId'
  | 'categoryId'
  | 'amountCents'
  | 'cadence'
  | 'nextDueDate'
>;

interface RecurringMatchCandidate {
  accountId: string;
  date: string;
  payee: string;
  amountCents: number;
}

const AMOUNT_TOLERANCE_RATIO = 0.15;

/** How far each cadence moves a due date, and how many days either side of it still match. */
const CADENCE_RULES: Record<
  RecurringCadence,
  { step: { days: number } | { months: number }; windowDays: number }
> = {
  weekly: { step: { days: 7 }, windowDays: 3 },
  biweekly: { step: { days: 14 }, windowDays: 6 },
  monthly: { step: { months: 1 }, windowDays: 10 },
  quarterly: { step: { months: 3 }, windowDays: 10 },
  yearly: { step: { months: 12 }, windowDays: 10 },
};

/** Returns the next due date, clamping to the last day of shorter months. */
export function advanceDueDate(isoDate: string, cadence: RecurringCadence): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;

  const { step } = CADENCE_RULES[cadence];
  if ('days' in step) {
    const dt = new Date(Date.UTC(y, m - 1, d));
    dt.setUTCDate(dt.getUTCDate() + step.days);
    return dt.toISOString().slice(0, 10);
  }

  const targetMonthIndex = m - 1 + step.months;
  const targetYear = y + Math.floor(targetMonthIndex / 12);
  const normalizedMonth = targetMonthIndex % 12;
  const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, normalizedMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(d, lastDayOfTargetMonth);

  return `${targetYear}-${String(normalizedMonth + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

function daysBetween(isoA: string, isoB: string): number {
  const a = Date.parse(`${isoA}T00:00:00Z`);
  const b = Date.parse(`${isoB}T00:00:00Z`);
  return Math.round(Math.abs(a - b) / 86_400_000);
}

/** Whether a transaction on `date` can satisfy the item's current occurrence. */
function isWithinDueWindow(
  item: Pick<MatchableRecurringItem, 'cadence' | 'nextDueDate'>,
  date: string,
): boolean {
  return daysBetween(item.nextDueDate, date) <= CADENCE_RULES[item.cadence].windowDays;
}

/**
 * Finds the first item matching on Account, direction, payee, due window and amount.
 * Both the window and the amount must match, so that a multi-month statement does not
 * match bills months away from `nextDueDate`.
 */
export function findMatchingRecurringItem<T extends MatchableRecurringItem>(
  activeItems: readonly T[],
  candidate: RecurringMatchCandidate,
): T | null {
  const payee = candidate.payee.toLowerCase();

  return (
    activeItems.find((item) => {
      if (item.accountId && item.accountId !== candidate.accountId) return false;
      if (Math.sign(item.amountCents) !== Math.sign(candidate.amountCents)) return false;

      const pattern = item.payeePattern.trim().toLowerCase();
      if (!pattern || !payee.includes(pattern)) return false;
      if (!isWithinDueWindow(item, candidate.date)) return false;

      const expected = Math.abs(item.amountCents);
      const difference = Math.abs(Math.abs(candidate.amountCents) - expected);
      return expected === 0 || difference / expected <= AMOUNT_TOLERANCE_RATIO;
    }) ?? null
  );
}

/**
 * Returns the new `nextDueDate` of each item advanced by the imported rows linked to it.
 * Rows are applied in date order, and a row outside the item's due window at that point
 * does not advance it.
 */
export function advanceMatchedDueDates(
  items: readonly Pick<MatchableRecurringItem, 'id' | 'cadence' | 'nextDueDate'>[],
  rows: readonly { date: string; recurringItemId?: string | null }[],
): Map<string, string> {
  const itemsById = new Map(items.map((item) => [item.id, item]));
  const advanced = new Map<string, string>();

  for (const row of [...rows].sort((a, b) => a.date.localeCompare(b.date))) {
    const item = row.recurringItemId ? itemsById.get(row.recurringItemId) : undefined;
    if (!item) continue;

    const nextDueDate = advanced.get(item.id) ?? item.nextDueDate;
    if (isWithinDueWindow({ cadence: item.cadence, nextDueDate }, row.date)) {
      advanced.set(item.id, advanceDueDate(nextDueDate, item.cadence));
    }
  }

  return advanced;
}
