import {
  buildTransactionsCsvFilename,
  bulkTransactionsSchema,
  createTransactionSchema,
  findAccountSplitAllocationIssues,
  serializeTransactionsCsv,
  TRANSACTION_EXPORT_MAX_ROWS,
  updateTransactionSchema,
  type BulkTransactionsResult,
  type ListTransactionsResponse,
  type PayeeSuggestion,
  type TransactionDetail,
  type TransactionSplitInput,
  type TransactionsSummary,
} from '@budgetapp/shared';
import { ApiError } from '../../lib/api';
import type { DemoRouteHandler, DemoState, DemoTransactionRecord } from '../types';

function validateDemoSplits(splits: readonly TransactionSplitInput[], parentAmountCents: number): void {
  if (splits.length < 2) {
    throw new ApiError('A Category Split must have at least 2 splits', 400);
  }

  const expectedSign = Math.sign(parentAmountCents);
  let sum = 0;

  for (const s of splits) {
    if (!Number.isInteger(s.amountCents) || s.amountCents === 0) {
      throw new ApiError('Split amount cannot be zero', 400);
    }
    if (Math.sign(s.amountCents) !== expectedSign) {
      throw new ApiError('Split amounts must match the sign of the transaction amount', 400);
    }
    sum += s.amountCents;
  }

  if (sum !== parentAmountCents) {
    throw new ApiError(
      `Split amounts (${sum}) must sum to transaction amount (${parentAmountCents})`,
      400,
    );
  }
}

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

export function parseDemoTransactionFilterQuery(
  query: URLSearchParams,
): Omit<DemoTransactionListFilters, 'limit' | 'offset'> {
  return {
    month: query.get('month') ?? undefined,
    startDate: query.get('startDate') ?? undefined,
    endDate: query.get('endDate') ?? undefined,
    accountId: query.get('accountId') ?? undefined,
    categoryId: query.get('categoryId') ?? undefined,
    search: query.get('search') ?? undefined,
    uncategorizedOnly: query.get('uncategorizedOnly') === 'true',
    transfersOnly: query.get('transfersOnly') === 'true',
  };
}

function filterDemoTransactions(
  state: DemoState,
  filters: Omit<DemoTransactionListFilters, 'limit' | 'offset'>,
): DemoTransactionRecord[] {
  const searchLower = filters.search?.trim().toLowerCase() ?? '';
  const validMonth =
    filters.month && /^\d{4}-\d{2}$/.test(filters.month) ? filters.month : undefined;

  return state.transactions
    .filter((tx) => {
      if (validMonth && !tx.date.startsWith(validMonth)) return false;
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
}

function summarizeDemoTransactions(
  filtered: readonly DemoTransactionRecord[],
  filters: Omit<DemoTransactionListFilters, 'limit' | 'offset'>,
): TransactionsSummary {
  if (filters.transfersOnly) {
    const transfers = filtered.filter((tx) => tx.isTransfer);
    const matchedIds = new Set(transfers.map((tx) => tx.id));
    let transferVolumeCents = 0;
    for (const tx of transfers) {
      if (tx.transferPeerId && matchedIds.has(tx.transferPeerId) && tx.id > tx.transferPeerId) {
        continue;
      }
      transferVolumeCents += Math.abs(tx.amountCents);
    }
    return {
      mode: 'transfers',
      count: transfers.length,
      inflowCents: 0,
      outflowCents: 0,
      netCents: 0,
      transferVolumeCents,
    };
  }

  let count = 0;
  let inflowCents = 0;
  let outflowCents = 0;

  for (const tx of filtered) {
    if (tx.isTransfer) continue;
    count += 1;
    const effectiveAmount = filters.categoryId
      ? tx.categoryId === filters.categoryId
        ? tx.amountCents
        : tx.splits
            .filter((s) => s.categoryId === filters.categoryId)
            .reduce((sum, s) => sum + s.amountCents, 0)
      : tx.amountCents;

    if (effectiveAmount > 0) inflowCents += effectiveAmount;
    else if (effectiveAmount < 0) outflowCents += -effectiveAmount;
  }

  return {
    mode: 'cashflow',
    count,
    inflowCents,
    outflowCents,
    netCents: inflowCents - outflowCents,
    transferVolumeCents: 0,
  };
}

export function listDemoTransactions(
  state: DemoState,
  filters: DemoTransactionListFilters = {},
): ListTransactionsResponse {
  const rawLimit = filters.limit ?? 100;
  const limit = Math.max(
    1,
    Math.min(Number.isFinite(rawLimit) && rawLimit > 0 ? Math.trunc(rawLimit) : 100, 500),
  );
  const rawOffset = filters.offset ?? 0;
  const offset = Math.max(Number.isFinite(rawOffset) ? Math.trunc(rawOffset) : 0, 0);

  const filtered = filterDemoTransactions(state, filters);
  const page = filtered.slice(offset, offset + limit);
  return {
    transactions: hydrateDemoTransactions(state, page),
    total: filtered.length,
    summary: summarizeDemoTransactions(filtered, filters),
  };
}

export function exportDemoTransactionsCsv(
  state: DemoState,
  filters: Omit<DemoTransactionListFilters, 'limit' | 'offset'> = {},
  maxRows = TRANSACTION_EXPORT_MAX_ROWS,
): {
  csv: string;
  filename: string;
  exportedCount: number;
  totalCount: number;
  truncated: boolean;
} {
  const safeCap = Math.max(
    1,
    Math.min(
      Number.isFinite(maxRows) && maxRows > 0 ? Math.trunc(maxRows) : TRANSACTION_EXPORT_MAX_ROWS,
      TRANSACTION_EXPORT_MAX_ROWS,
    ),
  );
  const filtered = filterDemoTransactions(state, filters);
  const capped = filtered.slice(0, safeCap);
  const hydrated = hydrateDemoTransactions(state, capped);
  return {
    csv: serializeTransactionsCsv(hydrated),
    filename: buildTransactionsCsvFilename(filters.month),
    exportedCount: hydrated.length,
    totalCount: filtered.length,
    truncated: filtered.length > hydrated.length,
  };
}

function listDemoPayeeSuggestions(
  state: DemoState,
  options: { search?: string; limit?: number } = {},
): PayeeSuggestion[] {
  const rawLimit = options.limit ?? 10;
  const limit = Math.max(
    1,
    Math.min(Number.isFinite(rawLimit) && rawLimit > 0 ? Math.trunc(rawLimit) : 10, 50),
  );
  const searchLower = options.search?.trim().toLowerCase() ?? '';
  const categoryNameById = new Map(state.categories.map((c) => [c.id, c.name]));

  const sorted = state.transactions
    .filter((tx) => {
      if (tx.isTransfer) return false;
      const trimmed = tx.payee.trim();
      if (!trimmed) return false;
      if (searchLower && !trimmed.toLowerCase().includes(searchLower)) return false;
      return true;
    })
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));

  const seen = new Map<
    string,
    {
      payee: string;
      lastUsedDate: string;
      resolvedCategory: boolean;
      categoryId: string | null;
    }
  >();
  let unresolvedCount = 0;

  for (const tx of sorted) {
    const trimmed = tx.payee.trim();
    const key = trimmed.toLowerCase();
    const isSplit = tx.splits.length > 0;

    const entry = seen.get(key);
    if (!entry) {
      if (seen.size >= limit) continue;
      const resolvedCategory = !isSplit;
      seen.set(key, {
        payee: trimmed,
        lastUsedDate: tx.date,
        resolvedCategory,
        categoryId: resolvedCategory ? (tx.categoryId ?? null) : null,
      });
      if (!resolvedCategory) unresolvedCount++;
    } else if (!entry.resolvedCategory && !isSplit) {
      entry.resolvedCategory = true;
      entry.categoryId = tx.categoryId ?? null;
      unresolvedCount--;
    }

    if (seen.size >= limit && unresolvedCount === 0) {
      break;
    }
  }

  return Array.from(seen.values()).map((entry) => ({
    payee: entry.payee,
    categoryId: entry.categoryId,
    categoryName: entry.categoryId ? (categoryNameById.get(entry.categoryId) ?? null) : null,
    lastUsedDate: entry.lastUsedDate,
  }));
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
        ...parseDemoTransactionFilterQuery(req.query),
        limit: Number.isFinite(parsedLimit) ? parsedLimit : undefined,
        offset: Number.isFinite(parsedOffset) ? parsedOffset : undefined,
      });
    },
  },
  {
    method: 'POST',
    pattern: /^\/transactions\/bulk$/,
    handle(ctx, req): BulkTransactionsResult {
      const input = ctx.parseBody(bulkTransactionsSchema, req.body);
      const state = ctx.store.getState();
      const uniqueIds = Array.from(new Set(input.transactionIds));
      if (uniqueIds.length === 0) {
        throw new ApiError('Select at least one transaction', 400);
      }

      const txById = new Map(state.transactions.map((t) => [t.id, t]));
      const foundRows: DemoTransactionRecord[] = [];
      for (const id of uniqueIds) {
        const row = txById.get(id);
        if (!row) {
          throw new ApiError('One or more transactions were not found', 404);
        }
        foundRows.push(row);
      }

      const now = ctx.store.nowIso();

      if (input.action === 'categorize') {
        let targetCategoryKind: 'expense' | 'income' | null = null;
        if (input.categoryId !== null) {
          const targetCategory = state.categories.find((c) => c.id === input.categoryId);
          if (!targetCategory) {
            throw new ApiError('Category not found', 404);
          }
          const targetGroup = state.categoryGroups.find((g) => g.id === targetCategory.groupId);
          if (!targetGroup) {
            throw new ApiError('Category group not found', 404);
          }
          targetCategoryKind = targetGroup.kind;
        }

        const eligibleRows: DemoTransactionRecord[] = [];
        let skippedTransferCount = 0;
        let skippedSplitCount = 0;

        for (const row of foundRows) {
          if (row.isTransfer) {
            skippedTransferCount++;
          } else if (row.splits.length > 0) {
            skippedSplitCount++;
          } else {
            eligibleRows.push(row);
          }
        }

        if (input.categoryId !== null && eligibleRows.length > 0) {
          const hasExpense = eligibleRows.some((r) => r.amountCents < 0);
          const hasIncome = eligibleRows.some((r) => r.amountCents > 0);
          if (hasExpense && hasIncome) {
            throw new ApiError('Select only expenses or only income to bulk-categorize', 400);
          }
          if (hasExpense && targetCategoryKind !== 'expense') {
            throw new ApiError('Expense transactions must use an expense category', 400);
          }
          if (hasIncome && targetCategoryKind !== 'income') {
            throw new ApiError('Income transactions must use an income category', 400);
          }
        }

        for (const row of eligibleRows) {
          row.categoryId = input.categoryId;
          row.updatedAt = now;
        }
        if (eligibleRows.length > 0) {
          ctx.store.save();
        }

        return {
          action: 'categorize',
          updatedCount: eligibleRows.length,
          skippedTransferCount,
          skippedSplitCount,
        };
      }

      if (input.action === 'change_account') {
        if (!state.accounts.some((a) => a.id === input.accountId)) {
          throw new ApiError('Account not found', 404);
        }

        const eligibleRows: DemoTransactionRecord[] = [];
        let skippedTransferCount = 0;

        for (const row of foundRows) {
          if (row.isTransfer) {
            skippedTransferCount++;
          } else {
            eligibleRows.push(row);
          }
        }

        for (const row of eligibleRows) {
          row.accountId = input.accountId;
          row.updatedAt = now;
        }
        if (eligibleRows.length > 0) {
          ctx.store.save();
        }

        return {
          action: 'change_account',
          updatedCount: eligibleRows.length,
          skippedTransferCount,
        };
      }

      const selectedSet = new Set(uniqueIds);
      const peerIdsToDelete = new Set<string>();
      for (const row of foundRows) {
        if (row.isTransfer && row.transferPeerId && !selectedSet.has(row.transferPeerId)) {
          peerIdsToDelete.add(row.transferPeerId);
        }
      }

      const idsToDelete = new Set<string>([...uniqueIds, ...peerIdsToDelete]);
      state.transactions = state.transactions.filter((t) => !idsToDelete.has(t.id));
      ctx.store.save();

      return {
        action: 'delete',
        deletedCount: idsToDelete.size,
        deletedPeerCount: peerIdsToDelete.size,
      };
    },
  },
  {
    method: 'GET',
    pattern: /^\/transactions\/payees$/,
    handle(ctx, req) {
      const limitParam = req.query.get('limit');
      const parsedLimit = limitParam ? Number.parseInt(limitParam, 10) : undefined;
      return listDemoPayeeSuggestions(ctx.store.getState(), {
        search: req.query.get('search') ?? undefined,
        limit: Number.isFinite(parsedLimit) ? parsedLimit : undefined,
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
  {
    method: 'POST',
    pattern: /^\/transactions$/,
    handle(ctx, req) {
      const input = ctx.parseBody(createTransactionSchema, req.body);
      const state = ctx.store.getState();
      const now = ctx.store.nowIso();

      if (input.kind === 'transfer') {
        const { fromAccountId, toAccountId, date, amountCents, payee, notes } = input;
        if (fromAccountId === toAccountId) {
          throw new ApiError('Source and destination accounts must be different', 400);
        }
        const fromAccount = state.accounts.find((a) => a.id === fromAccountId);
        const toAccount = state.accounts.find((a) => a.id === toAccountId);
        if (!fromAccount || !toAccount) {
          throw new ApiError('Source or destination account not found', 404);
        }

        const fromTxId = ctx.store.nextId('tx');
        const toTxId = ctx.store.nextId('tx');
        const customPayee = payee?.trim();

        const fromRecord: DemoTransactionRecord = {
          id: fromTxId,
          accountId: fromAccountId,
          date,
          payee: customPayee || `Transfer to ${toAccount.name}`,
          notes: notes ?? null,
          amountCents: -amountCents,
          categoryId: null,
          isTransfer: true,
          transferPeerId: toTxId,
          recurringItemId: null,
          externalId: null,
          importHash: null,
          createdAt: now,
          updatedAt: now,
          splits: [],
        };
        const toRecord: DemoTransactionRecord = {
          id: toTxId,
          accountId: toAccountId,
          date,
          payee: customPayee || `Transfer from ${fromAccount.name}`,
          notes: notes ?? null,
          amountCents,
          categoryId: null,
          isTransfer: true,
          transferPeerId: fromTxId,
          recurringItemId: null,
          externalId: null,
          importHash: null,
          createdAt: now,
          updatedAt: now,
          splits: [],
        };

        state.transactions.push(fromRecord, toRecord);
        ctx.store.save();

        const [fromCreated, toCreated] = hydrateDemoTransactions(state, [fromRecord, toRecord]);
        return { transaction: fromCreated, peerTransaction: toCreated };
      }

      if (input.kind === 'account_split') {
        const { date, payee, notes, amountCents, categoryId, allocations } = input;
        const [firstIssue] = findAccountSplitAllocationIssues(allocations, amountCents);
        if (firstIssue) {
          throw new ApiError(firstIssue.message, 400);
        }

        const accountIds = new Set(state.accounts.map((a) => a.id));
        if (allocations.some((a) => !accountIds.has(a.accountId))) {
          throw new ApiError('One or more accounts were not found', 404);
        }
        if (categoryId && !state.categories.some((c) => c.id === categoryId)) {
          throw new ApiError('Category not found', 404);
        }

        const createdRecords: DemoTransactionRecord[] = allocations.map((allocation) => ({
          id: ctx.store.nextId('tx'),
          accountId: allocation.accountId,
          date,
          payee,
          notes: notes ?? null,
          amountCents: allocation.amountCents,
          categoryId: categoryId ?? null,
          isTransfer: false,
          transferPeerId: null,
          recurringItemId: null,
          externalId: null,
          importHash: null,
          createdAt: now,
          updatedAt: now,
          splits: [],
        }));

        state.transactions.push(...createdRecords);
        ctx.store.save();
        return { transactions: hydrateDemoTransactions(state, createdRecords) };
      }

      const { accountId, date, payee, notes, amountCents, categoryId, splits } = input;
      const hasSplits = Boolean(splits && splits.length > 0);
      if (hasSplits && splits) {
        validateDemoSplits(splits, amountCents);
      }

      if (!state.accounts.some((a) => a.id === accountId)) {
        throw new ApiError('Account not found', 404);
      }
      if (hasSplits && splits) {
        const categoryIds = new Set(state.categories.map((c) => c.id));
        if (splits.some((s) => !categoryIds.has(s.categoryId))) {
          throw new ApiError('One or more split categories were not found', 404);
        }
      } else if (categoryId && !state.categories.some((c) => c.id === categoryId)) {
        throw new ApiError('Category not found', 404);
      }

      const id = ctx.store.nextId('tx');
      const record: DemoTransactionRecord = {
        id,
        accountId,
        date,
        payee,
        notes: notes ?? null,
        amountCents,
        categoryId: hasSplits ? null : (categoryId ?? null),
        isTransfer: false,
        transferPeerId: null,
        recurringItemId: null,
        externalId: null,
        importHash: null,
        createdAt: now,
        updatedAt: now,
        splits:
          hasSplits && splits
            ? splits.map((s) => ({
                id: ctx.store.nextId('split'),
                transactionId: id,
                categoryId: s.categoryId,
                amountCents: s.amountCents,
                memo: s.memo ?? null,
              }))
            : [],
      };
      state.transactions.push(record);
      ctx.store.save();
      return hydrateDemoTransactions(state, [record])[0];
    },
  },
  {
    method: 'PATCH',
    pattern: /^\/transactions\/([^/]+)$/,
    handle(ctx, req, match) {
      const id = decodeURIComponent(match[1]);
      const data = ctx.parseBody(updateTransactionSchema, req.body);
      const state = ctx.store.getState();
      const existing = state.transactions.find((t) => t.id === id);
      if (!existing) {
        throw new ApiError('Transaction not found', 404);
      }

      if (!Object.values(data).some((v) => v !== undefined)) {
        return hydrateDemoTransactions(state, [existing])[0];
      }

      if (data.accountId !== undefined && !state.accounts.some((a) => a.id === data.accountId)) {
        throw new ApiError('Account not found', 404);
      }

      const now = ctx.store.nowIso();

      if (existing.isTransfer) {
        if (data.categoryId !== undefined && data.categoryId !== null) {
          throw new ApiError('Cannot assign a category to a transfer transaction', 400);
        }
        if (data.splits !== undefined && data.splits.length > 0) {
          throw new ApiError('Cannot add splits to a transfer transaction', 400);
        }

        const peer = existing.transferPeerId
          ? state.transactions.find((t) => t.id === existing.transferPeerId)
          : undefined;
        if (peer && data.accountId !== undefined && data.accountId === peer.accountId) {
          throw new ApiError('Source and destination accounts must be different', 400);
        }

        existing.accountId = data.accountId ?? existing.accountId;
        existing.date = data.date ?? existing.date;
        existing.payee = data.payee ?? existing.payee;
        if (data.notes !== undefined) existing.notes = data.notes;
        existing.amountCents = data.amountCents ?? existing.amountCents;
        existing.updatedAt = now;

        if (peer) {
          if (data.date !== undefined) peer.date = data.date;
          if (data.notes !== undefined) peer.notes = data.notes;
          if (data.amountCents !== undefined) peer.amountCents = -data.amountCents;
          peer.updatedAt = now;
        }

        ctx.store.save();
        return hydrateDemoTransactions(state, [existing])[0];
      }

      const effectiveAmount = data.amountCents ?? existing.amountCents;
      if (data.splits !== undefined) {
        if (data.splits.length === 1) {
          throw new ApiError(
            'A Category Split must have at least 2 splits (or clear splits)',
            400,
          );
        }
        if (data.splits.length >= 2) {
          validateDemoSplits(data.splits, effectiveAmount);
          const categoryIds = new Set(state.categories.map((c) => c.id));
          if (data.splits.some((s) => !categoryIds.has(s.categoryId))) {
            throw new ApiError('One or more split categories were not found', 404);
          }
        } else if (data.categoryId && !state.categories.some((c) => c.id === data.categoryId)) {
          throw new ApiError('Category not found', 404);
        }
      } else {
        if (existing.splits.length > 0 && data.amountCents !== undefined) {
          const existingSum = existing.splits.reduce((acc, s) => acc + s.amountCents, 0);
          if (existingSum !== data.amountCents) {
            throw new ApiError(
              'Amount changed on a Category Split; please provide updated splits.',
              400,
            );
          }
        }
        if (data.categoryId && !state.categories.some((c) => c.id === data.categoryId)) {
          throw new ApiError('Category not found', 404);
        }
      }

      const hasNewSplits = data.splits !== undefined && data.splits.length >= 2;
      const clearedSplits = data.splits !== undefined && data.splits.length === 0;
      const keepsExistingSplits = data.splits === undefined && existing.splits.length > 0;

      const nextCategoryId =
        hasNewSplits || keepsExistingSplits
          ? null
          : data.categoryId !== undefined
            ? data.categoryId
            : clearedSplits
              ? (data.categoryId ?? null)
              : existing.categoryId;

      existing.accountId = data.accountId ?? existing.accountId;
      existing.date = data.date ?? existing.date;
      existing.payee = data.payee ?? existing.payee;
      if (data.notes !== undefined) existing.notes = data.notes;
      existing.amountCents = effectiveAmount;
      existing.categoryId = nextCategoryId;
      existing.updatedAt = now;

      if (data.splits !== undefined) {
        existing.splits = data.splits.map((s) => ({
          id: ctx.store.nextId('split'),
          transactionId: id,
          categoryId: s.categoryId,
          amountCents: s.amountCents,
          memo: s.memo ?? null,
        }));
      }

      ctx.store.save();
      return hydrateDemoTransactions(state, [existing])[0];
    },
  },
  {
    method: 'DELETE',
    pattern: /^\/transactions\/([^/]+)$/,
    handle(ctx, _req, match) {
      const id = decodeURIComponent(match[1]);
      const state = ctx.store.getState();
      const existing = state.transactions.find((t) => t.id === id);
      if (!existing) {
        throw new ApiError('Transaction not found', 404);
      }

      const deletedPeerId = existing.isTransfer ? (existing.transferPeerId ?? null) : null;
      const idsToDelete = new Set<string>(deletedPeerId ? [id, deletedPeerId] : [id]);
      state.transactions = state.transactions.filter((t) => !idsToDelete.has(t.id));
      ctx.store.save();

      return { deleted: true as const, id, deletedPeerId };
    },
  },
];
