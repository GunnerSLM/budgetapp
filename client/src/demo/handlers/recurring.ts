import {
  logRecurringSchema,
  type RecurringCadence,
  type RecurringItemDetail,
} from '@budgetapp/shared';
import { ApiError } from '../../lib/api';
import type { DemoRecurringRecord, DemoRouteHandler, DemoState } from '../types';
import { hydrateDemoTransactions } from './transactions';

function advanceDueDate(isoDate: string, cadence: RecurringCadence): string {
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

function hydrateRecurringItems(
  state: DemoState,
  rows: readonly DemoRecurringRecord[],
): RecurringItemDetail[] {
  if (rows.length === 0) return [];
  const accountNameById = new Map(state.accounts.map((a) => [a.id, a.name]));
  const categoryNameById = new Map(state.categories.map((c) => [c.id, c.name]));

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    payeePattern: r.payeePattern,
    accountId: r.accountId,
    accountName: accountNameById.get(r.accountId) ?? null,
    categoryId: r.categoryId,
    categoryName: categoryNameById.get(r.categoryId) ?? null,
    amountCents: r.amountCents,
    cadence: r.cadence,
    nextDueDate: r.nextDueDate,
    isActive: r.isActive,
  }));
}

export function listUpcomingDemoRecurring(
  state: DemoState,
  month: string,
): RecurringItemDetail[] {
  const monthEnd = `${month}-31`;
  const relevant = state.recurringItems
    .filter((r) => r.isActive && r.nextDueDate <= monthEnd)
    .sort((a, b) => a.nextDueDate.localeCompare(b.nextDueDate) || a.name.localeCompare(b.name));
  return hydrateRecurringItems(state, relevant);
}

export const recurringHandlers: DemoRouteHandler[] = [
  {
    method: 'GET',
    pattern: /^\/recurring$/,
    handle(ctx) {
      const state = ctx.store.getState();
      const sorted = [...state.recurringItems].sort(
        (a, b) => a.nextDueDate.localeCompare(b.nextDueDate) || a.name.localeCompare(b.name),
      );
      return hydrateRecurringItems(state, sorted);
    },
  },
  {
    method: 'POST',
    pattern: /^\/recurring\/([^/]+)\/log$/,
    handle(ctx, req, match) {
      const id = decodeURIComponent(match[1]);
      const overrides = ctx.parseBody(logRecurringSchema, req.body ?? {});
      const state = ctx.store.getState();
      const existing = state.recurringItems.find((r) => r.id === id);
      if (!existing) {
        throw new ApiError('Recurring item not found', 404);
      }

      const nowIso = ctx.store.nowIso();
      const txId = ctx.store.nextId('tx');
      const txRecord = {
        id: txId,
        accountId: existing.accountId,
        date: overrides.date ?? existing.nextDueDate,
        payee: existing.name,
        notes: overrides.notes ?? null,
        amountCents: overrides.amountCents ?? existing.amountCents,
        categoryId: existing.categoryId,
        isTransfer: false,
        transferPeerId: null,
        recurringItemId: existing.id,
        externalId: null,
        importHash: null,
        createdAt: nowIso,
        updatedAt: nowIso,
        splits: [],
      };

      state.transactions.push(txRecord);
      existing.nextDueDate = advanceDueDate(existing.nextDueDate, existing.cadence);
      ctx.store.save();

      return {
        transaction: hydrateDemoTransactions(state, [txRecord])[0],
        recurringItem: hydrateRecurringItems(state, [existing])[0],
      };
    },
  },
];
