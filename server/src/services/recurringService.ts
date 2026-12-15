import { and, asc, eq } from 'drizzle-orm';
import type { RecurringCadence, RecurringItemDetail } from '@budgetapp/shared';
import type { AppDatabase } from '../db/index.js';
import { accounts, categories, recurringItems } from '../db/schema.js';

export type RecurringRecord = typeof recurringItems.$inferSelect;

export function advanceDueDate(isoDate: string, cadence: RecurringCadence): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;

  if (cadence === 'weekly' || cadence === 'biweekly') {
    const dt = new Date(Date.UTC(y, m - 1, d));
    dt.setUTCDate(dt.getUTCDate() + (cadence === 'weekly' ? 7 : 14));
    return dt.toISOString().slice(0, 10);
  }

  const monthsToAdd = cadence === 'monthly' ? 1 : cadence === 'quarterly' ? 3 : 12;
  const targetMonthIndex = m - 1 + monthsToAdd;
  const targetYear = y + Math.floor(targetMonthIndex / 12);
  const normalizedMonth = ((targetMonthIndex % 12) + 12) % 12;
  const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, normalizedMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(d, lastDayOfTargetMonth);

  return `${targetYear}-${String(normalizedMonth + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

export function daysBetween(isoA: string, isoB: string): number {
  const a = Date.parse(`${isoA}T00:00:00Z`);
  const b = Date.parse(`${isoB}T00:00:00Z`);
  return Math.round(Math.abs(a - b) / 86_400_000);
}

/**
 * Returns the maximum number of days around `nextDueDate` within which an imported
 * transaction is considered to satisfy that recurring occurrence.
 */
export function recurringMatchWindowDays(cadence: RecurringCadence): number {
  switch (cadence) {
    case 'weekly':
      return 3;
    case 'biweekly':
      return 6;
    default:
      return 10;
  }
}

export function findMatchingRecurringItem(
  items: RecurringRecord[],
  candidate: {
    accountId: string;
    date: string;
    payee: string;
    amountCents: number;
  },
): RecurringRecord | null {
  const payeeLower = candidate.payee.toLowerCase();

  for (const item of items) {
    if (!item.isActive) continue;
    // Enforce account match when recurring item is bound to an account
    if (item.accountId && item.accountId !== candidate.accountId) continue;
    // Same direction (both expense or both income)
    if (Math.sign(item.amountCents) !== Math.sign(candidate.amountCents)) continue;

    const patternLower = item.payeePattern.trim().toLowerCase();
    if (!patternLower || !payeeLower.includes(patternLower)) continue;

    // Require BOTH date proximity AND close amount (<= 15% diff) so historical
    // multi-month imports don't falsely match bills months away from nextDueDate.
    const diffDays = daysBetween(item.nextDueDate, candidate.date);
    const windowDays = recurringMatchWindowDays(item.cadence);
    const amountRatio =
      Math.abs(item.amountCents) > 0
        ? Math.abs(Math.abs(candidate.amountCents) - Math.abs(item.amountCents)) /
          Math.abs(item.amountCents)
        : 0;

    if (diffDays <= windowDays && amountRatio <= 0.15) {
      return item;
    }
  }

  return null;
}

export function hydrateRecurringItems(
  db: AppDatabase,
  memberId: string,
  rows: RecurringRecord[],
): RecurringItemDetail[] {
  if (rows.length === 0) return [];
  const allAccounts = db.select().from(accounts).where(eq(accounts.memberId, memberId)).all();
  const accountMap = new Map(allAccounts.map((a) => [a.id, a.name]));
  const allCats = db.select().from(categories).where(eq(categories.memberId, memberId)).all();
  const catMap = new Map(allCats.map((c) => [c.id, c.name]));

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    payeePattern: r.payeePattern,
    accountId: r.accountId,
    accountName: accountMap.get(r.accountId) ?? null,
    categoryId: r.categoryId,
    categoryName: catMap.get(r.categoryId) ?? null,
    amountCents: r.amountCents,
    cadence: r.cadence,
    nextDueDate: r.nextDueDate,
    isActive: r.isActive,
  }));
}

export function listUpcomingRecurring(
  db: AppDatabase,
  memberId: string,
  month: string,
): RecurringItemDetail[] {
  const allActive = db
    .select()
    .from(recurringItems)
    .where(and(eq(recurringItems.memberId, memberId), eq(recurringItems.isActive, true)))
    .orderBy(asc(recurringItems.nextDueDate), asc(recurringItems.name))
    .all();

  // Include active items due on or before the end of the selected month (catches overdue + this month's upcoming)
  const monthEnd = `${month}-31`;
  const relevant = allActive.filter((r) => r.nextDueDate <= monthEnd);
  return hydrateRecurringItems(db, memberId, relevant);
}
