import type { TransactionDetail } from '@budgetapp/shared';
import { ApiError } from '../../lib/api';
import type { DemoRouteHandler, DemoState, DemoTransactionRecord } from '../types';

export function hydrateDemoTransactions(
  state: DemoState,
  rows: readonly DemoTransactionRecord[],
): TransactionDetail[] {
  if (rows.length === 0) return [];

  const accountNameById = new Map(state.accounts.map((a) => [a.id, a.name]));
  const categoryNameById = new Map(state.categories.map((c) => [c.id, c.name]));
  const txById = new Map(state.transactions.map((t) => [t.id, t]));

  return rows.map((tx) => {
    const peer = tx.transferPeerId ? txById.get(tx.transferPeerId) : undefined;
    return {
      id: tx.id,
      accountId: tx.accountId,
      accountName: accountNameById.get(tx.accountId),
      date: tx.date,
      payee: tx.payee,
      notes: tx.notes,
      amountCents: tx.amountCents,
      categoryId: tx.categoryId,
      categoryName: tx.categoryId ? (categoryNameById.get(tx.categoryId) ?? null) : null,
      isTransfer: tx.isTransfer,
      transferPeerId: tx.transferPeerId,
      transferPeerAccountId: peer?.accountId ?? null,
      transferPeerAccountName: peer ? (accountNameById.get(peer.accountId) ?? null) : null,
      recurringItemId: tx.recurringItemId,
      createdAt: tx.createdAt,
      updatedAt: tx.updatedAt,
      splits: tx.splits.map((s) => ({
        id: s.id,
        transactionId: s.transactionId,
        categoryId: s.categoryId,
        categoryName: categoryNameById.get(s.categoryId),
        amountCents: s.amountCents,
        memo: s.memo,
      })),
    };
  });
}

export interface DemoTransactionListFilters {
  month?: string;
  startDate?: string;
  endDate?: string;
  accountId?: string;
  categoryId?: string;
  search?: string;
  uncategorizedOnly?: boolean;
  transfersOnly?: boolean;
  limit?: number;
  offset?: number;
}

export function listDemoTransactions(
  state: DemoState,
  filters: DemoTransactionListFilters = {},
): { transactions: TransactionDetail[]; total: number } {
  const limit = Math.max(1, Math.min(500, filters.limit ?? 100));
  const offset = Math.max(0, filters.offset ?? 0);
  const searchLower = filters.search?.trim().toLowerCase() ?? '';

  const filtered = state.transactions
    .filter((tx) => {
      if (filters.month && !tx.date.startsWith(filters.month)) return false;
      if (filters.startDate && tx.date < filters.startDate) return false;
      if (filters.endDate && tx.date > filters.endDate) return false;
      if (filters.accountId && tx.accountId !== filters.accountId) return false;
      if (filters.transfersOnly && !tx.isTransfer) return false;
      if (filters.uncategorizedOnly) {
        if (tx.isTransfer || tx.categoryId !== null || tx.splits.length > 0) return false;
      }
      if (filters.categoryId) {
        const directMatch = tx.categoryId === filters.categoryId;
        const splitMatch = tx.splits.some((s) => s.categoryId === filters.categoryId);
        if (!directMatch && !splitMatch) return false;
      }
      if (searchLower) {
        const inPayee = tx.payee.toLowerCase().includes(searchLower);
        const inNotes = (tx.notes ?? '').toLowerCase().includes(searchLower);
        if (!inPayee && !inNotes) return false;
      }
      return true;
    })
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));

  const page = filtered.slice(offset, offset + limit);
  return {
    transactions: hydrateDemoTransactions(state, page),
    total: filtered.length,
  };
}

export const transactionHandlers: DemoRouteHandler[] = [
  {
    method: 'GET',
    pattern: /^\/transactions$/,
    handle(ctx, req) {
      const limitParam = req.query.get('limit');
      const offsetParam = req.query.get('offset');
      const parsedLimit = limitParam ? Number.parseInt(limitParam, 10) : undefined;
      const parsedOffset = offsetParam ? Number.parseInt(offsetParam, 10) : undefined;

      return listDemoTransactions(ctx.store.getState(), {
        month: req.query.get('month') ?? undefined,
        startDate: req.query.get('startDate') ?? undefined,
        endDate: req.query.get('endDate') ?? undefined,
        accountId: req.query.get('accountId') ?? undefined,
        categoryId: req.query.get('categoryId') ?? undefined,
        search: req.query.get('search') ?? undefined,
        uncategorizedOnly: req.query.get('uncategorizedOnly') === 'true',
        transfersOnly: req.query.get('transfersOnly') === 'true',
        limit: Number.isFinite(parsedLimit) ? parsedLimit : undefined,
        offset: Number.isFinite(parsedOffset) ? parsedOffset : undefined,
      });
    },
  },
  {
    method: 'GET',
    pattern: /^\/transactions\/([^/]+)$/,
    handle(ctx, _req, match) {
      const id = decodeURIComponent(match[1]);
      const state = ctx.store.getState();
      const tx = state.transactions.find((t) => t.id === id);
      if (!tx) {
        throw new ApiError('Transaction not found', 404);
      }
      return hydrateDemoTransactions(state, [tx])[0];
    },
  },
];
