import {
  advanceDueDate,
  createRecurringSchema,
  logRecurringSchema,
  updateRecurringSchema,
  type RecurringItemDetail,
} from '@budgetapp/shared';
import { ApiError } from '../../lib/api';
import type { DemoRecurringRecord, DemoRouteHandler, DemoState } from '../types';
import { hydrateDemoTransactions } from './transactions';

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
    pattern: /^\/recurring$/,
    handle(ctx, req) {
      const input = ctx.parseBody(createRecurringSchema, req.body);
      const state = ctx.store.getState();

      if (!state.accounts.some((a) => a.id === input.accountId)) {
        throw new ApiError('Account not found', 404);
      }
      if (!state.categories.some((c) => c.id === input.categoryId)) {
        throw new ApiError('Category not found', 404);
      }

      const created: DemoRecurringRecord = {
        id: ctx.store.nextId('rec'),
        name: input.name,
        payeePattern: input.payeePattern,
        accountId: input.accountId,
        categoryId: input.categoryId,
        amountCents: input.amountCents,
        cadence: input.cadence,
        nextDueDate: input.nextDueDate,
        isActive: input.isActive,
      };
      state.recurringItems.push(created);
      ctx.store.save();

      return hydrateRecurringItems(state, [created])[0];
    },
  },
  {
    method: 'PATCH',
    pattern: /^\/recurring\/([^/]+)$/,
    handle(ctx, req, match) {
      const id = decodeURIComponent(match[1]);
      const input = ctx.parseBody(updateRecurringSchema, req.body);
      const state = ctx.store.getState();
      const existing = state.recurringItems.find((r) => r.id === id);
      if (!existing) {
        throw new ApiError('Recurring item not found', 404);
      }

      if (input.accountId !== undefined && !state.accounts.some((a) => a.id === input.accountId)) {
        throw new ApiError('Account not found', 404);
      }
      if (
        input.categoryId !== undefined &&
        !state.categories.some((c) => c.id === input.categoryId)
      ) {
        throw new ApiError('Category not found', 404);
      }

      if (input.name !== undefined) existing.name = input.name;
      if (input.payeePattern !== undefined) existing.payeePattern = input.payeePattern;
      if (input.accountId !== undefined) existing.accountId = input.accountId;
      if (input.categoryId !== undefined) existing.categoryId = input.categoryId;
      if (input.amountCents !== undefined) existing.amountCents = input.amountCents;
      if (input.cadence !== undefined) existing.cadence = input.cadence;
      if (input.nextDueDate !== undefined) existing.nextDueDate = input.nextDueDate;
      if (input.isActive !== undefined) existing.isActive = input.isActive;

      ctx.store.save();
      return hydrateRecurringItems(state, [existing])[0];
    },
  },
  {
    method: 'DELETE',
    pattern: /^\/recurring\/([^/]+)$/,
    handle(ctx, _req, match) {
      const id = decodeURIComponent(match[1]);
      const state = ctx.store.getState();
      const existing = state.recurringItems.find((r) => r.id === id);
      if (!existing) {
        throw new ApiError('Recurring item not found', 404);
      }

      state.recurringItems = state.recurringItems.filter((r) => r.id !== id);
      for (const tx of state.transactions) {
        if (tx.recurringItemId === id) {
          tx.recurringItemId = null;
        }
      }
      ctx.store.save();
      return { deleted: true as const, id };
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
