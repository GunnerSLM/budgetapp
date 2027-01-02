import crypto from 'node:crypto';
import { and, desc, eq, gte, inArray, isNotNull, lte, or, sql, type SQL } from 'drizzle-orm';
import {
  buildTransactionsCsvFilename,
  findAccountSplitAllocationIssues,
  serializeTransactionsCsv,
  TRANSACTION_EXPORT_MAX_ROWS,
  type AccountSplitAllocationInput,
  type AccountWithBalance,
  type BulkTransactionsInput,
  type BulkTransactionsResult,
  type CreateAccountInput,
  type CreateTransactionInput,
  type ListTransactionsResponse,
  type PayeeSuggestion,
  type TransactionDetail,
  type TransactionSplit,
  type TransactionSplitInput,
  type UpdateAccountInput,
  type UpdateTransactionInput,
} from '@budgetapp/shared';
import { accounts, categories, categoryGroups, transactions } from '../db/schema.js';
import { DomainError } from '../lib/domainError.js';
import { hasPatchValues } from '../lib/http.js';
import {
  uncategorizedTransactionCondition,
  type MemberWorkspace,
} from './memberWorkspace.js';

export interface ListTransactionsFilter {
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

export type ListTransactionsResult = ListTransactionsResponse;

export interface ExportTransactionsCsvResult {
  csv: string;
  filename: string;
  exportedCount: number;
  totalCount: number;
  truncated: boolean;
}

export interface ListPayeeSuggestionsOptions {
  search?: string;
  limit?: number;
}

export interface TransferCreationResult {
  transaction: TransactionDetail;
  peerTransaction: TransactionDetail;
}

export interface AccountSplitCreationResult {
  transactions: TransactionDetail[];
}

export interface DeleteTransactionResult {
  deleted: true;
  id: string;
  deletedPeerId: string | null;
}

export interface DeleteAccountResult {
  deleted: true;
  id: string;
}

function validateAccountSplitAllocations(
  allocations: AccountSplitAllocationInput[],
  totalAmountCents: number,
): void {
  const [firstIssue] = findAccountSplitAllocationIssues(allocations, totalAmountCents);
  if (firstIssue) {
    throw new DomainError('VALIDATION', firstIssue.message);
  }
}

function validateSplits(splits: TransactionSplitInput[], parentAmountCents: number): void {
  if (splits.length < 2) {
    throw new DomainError('VALIDATION', 'A split transaction must have at least 2 splits');
  }

  const expectedSign = Math.sign(parentAmountCents);
  let sum = 0;

  for (const s of splits) {
    if (!Number.isInteger(s.amountCents) || s.amountCents === 0) {
      throw new DomainError('VALIDATION', 'Split amount cannot be zero');
    }
    if (Math.sign(s.amountCents) !== expectedSign) {
      throw new DomainError(
        'VALIDATION',
        'Split amounts must match the sign of the transaction amount',
      );
    }
    sum += s.amountCents;
  }

  if (sum !== parentAmountCents) {
    throw new DomainError(
      'VALIDATION',
      `Split amounts (${sum}) must sum to transaction amount (${parentAmountCents})`,
    );
  }
}

export function hydrateTransactions(
  workspace: MemberWorkspace,
  rows: (typeof transactions.$inferSelect)[],
): TransactionDetail[] {
  if (rows.length === 0) return [];

  const txIds = rows.map((r) => r.id);
  const accountMap = workspace.getAccountNameMap();
  const categoryMap = workspace.getCategoryNameMap();
  const splitRows = workspace.listSplitsForTransactions(txIds);

  const splitsByTx = new Map<string, TransactionSplit[]>();
  for (const s of splitRows) {
    const list = splitsByTx.get(s.transactionId) ?? [];
    list.push({
      id: s.id,
      transactionId: s.transactionId,
      categoryId: s.categoryId,
      categoryName: categoryMap.get(s.categoryId) ?? undefined,
      amountCents: s.amountCents,
      memo: s.memo,
    });
    splitsByTx.set(s.transactionId, list);
  }

  const peerIds = rows.map((r) => r.transferPeerId).filter((id): id is string => Boolean(id));
  const peerAccountByPeerTx = new Map<string, string>();
  if (peerIds.length > 0) {
    const peerRows = workspace.findAll(transactions, {
      where: inArray(transactions.id, peerIds),
    });
    for (const p of peerRows) {
      peerAccountByPeerTx.set(p.id, p.accountId);
    }
  }

  return rows.map((row) => {
    const peerAccountId = row.transferPeerId
      ? (peerAccountByPeerTx.get(row.transferPeerId) ?? null)
      : null;

    return {
      id: row.id,
      accountId: row.accountId,
      accountName: accountMap.get(row.accountId),
      date: row.date,
      payee: row.payee,
      notes: row.notes,
      amountCents: row.amountCents,
      categoryId: row.categoryId,
      categoryName: row.categoryId ? (categoryMap.get(row.categoryId) ?? null) : null,
      isTransfer: row.isTransfer,
      transferPeerId: row.transferPeerId,
      transferPeerAccountId: peerAccountId,
      transferPeerAccountName: peerAccountId ? (accountMap.get(peerAccountId) ?? null) : null,
      recurringItemId: row.recurringItemId,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      splits: splitsByTx.get(row.id) ?? [],
    };
  });
}

function buildTransactionFilterWhere(filter: ListTransactionsFilter): SQL | undefined {
  const conditions: (SQL | undefined)[] = [];

  if (filter.month && /^\d{4}-\d{2}$/.test(filter.month)) {
    conditions.push(gte(transactions.date, `${filter.month}-01`));
    conditions.push(lte(transactions.date, `${filter.month}-31`));
  }

  if (filter.startDate) {
    conditions.push(gte(transactions.date, filter.startDate));
  }

  if (filter.endDate) {
    conditions.push(lte(transactions.date, filter.endDate));
  }

  if (filter.accountId) {
    conditions.push(eq(transactions.accountId, filter.accountId));
  }

  if (filter.transfersOnly) {
    conditions.push(eq(transactions.isTransfer, true));
  }

  if (filter.uncategorizedOnly) {
    conditions.push(uncategorizedTransactionCondition());
  }

  if (filter.categoryId) {
    conditions.push(
      or(
        eq(transactions.categoryId, filter.categoryId),
        sql`EXISTS (SELECT 1 FROM transaction_splits WHERE transaction_splits.transaction_id = ${transactions.id} AND transaction_splits.category_id = ${filter.categoryId})`,
      ),
    );
  }

  const search = filter.search?.trim();
  if (search) {
    const escaped = search.toLowerCase().replace(/[\\%_]/g, (ch) => `\\${ch}`);
    const pattern = `%${escaped}%`;
    conditions.push(
      or(
        sql`LOWER(${transactions.payee}) LIKE ${pattern} ESCAPE '\\'`,
        sql`LOWER(COALESCE(${transactions.notes}, '')) LIKE ${pattern} ESCAPE '\\'`,
      ),
    );
  }

  return conditions.length > 0 ? and(...conditions) : undefined;
}

export function listTransactions(
  workspace: MemberWorkspace,
  filter: ListTransactionsFilter = {},
): ListTransactionsResult {
  const rawLimit = filter.limit ?? 100;
  const limit = Math.max(
    1,
    Math.min(Number.isFinite(rawLimit) && rawLimit > 0 ? Math.trunc(rawLimit) : 100, 500),
  );
  const rawOffset = filter.offset ?? 0;
  const offset = Math.max(Number.isFinite(rawOffset) ? Math.trunc(rawOffset) : 0, 0);

  const whereClause = buildTransactionFilterWhere(filter);

  const total = workspace.count(transactions, whereClause);
  const summary = workspace.summarizeTransactions(whereClause, {
    transfersOnly: filter.transfersOnly,
    categoryId: filter.categoryId,
  });
  const rows = workspace.findAll(transactions, {
    where: whereClause,
    orderBy: [desc(transactions.date), desc(transactions.createdAt)],
    limit,
    offset,
  });

  return {
    transactions: hydrateTransactions(workspace, rows),
    total,
    summary,
  };
}

export function exportTransactionsCsv(
  workspace: MemberWorkspace,
  filter: Omit<ListTransactionsFilter, 'limit' | 'offset'> = {},
  maxRows = TRANSACTION_EXPORT_MAX_ROWS,
): ExportTransactionsCsvResult {
  const safeCap = Math.max(
    1,
    Math.min(
      Number.isFinite(maxRows) && maxRows > 0 ? Math.trunc(maxRows) : TRANSACTION_EXPORT_MAX_ROWS,
      TRANSACTION_EXPORT_MAX_ROWS,
    ),
  );
  const whereClause = buildTransactionFilterWhere(filter);
  const totalCount = workspace.count(transactions, whereClause);
  const rows = workspace.findAll(transactions, {
    where: whereClause,
    orderBy: [desc(transactions.date), desc(transactions.createdAt)],
    limit: safeCap,
    offset: 0,
  });
  const hydrated = hydrateTransactions(workspace, rows);

  return {
    csv: serializeTransactionsCsv(hydrated),
    filename: buildTransactionsCsvFilename(filter.month),
    exportedCount: hydrated.length,
    totalCount,
    truncated: totalCount > hydrated.length,
  };
}

export function listPayeeSuggestions(
  workspace: MemberWorkspace,
  options: ListPayeeSuggestionsOptions = {},
): PayeeSuggestion[] {
  const rawLimit = options.limit ?? 10;
  const limit = Math.max(
    1,
    Math.min(Number.isFinite(rawLimit) && rawLimit > 0 ? Math.trunc(rawLimit) : 10, 50),
  );

  const conditions: (SQL | undefined)[] = [eq(transactions.isTransfer, false)];

  const search = options.search?.trim();
  if (search) {
    const escaped = search.toLowerCase().replace(/[\\%_]/g, (ch) => `\\${ch}`);
    const pattern = `%${escaped}%`;
    conditions.push(sql`LOWER(${transactions.payee}) LIKE ${pattern} ESCAPE '\\'`);
  }

  const rows = workspace.findAll(transactions, {
    where: and(...conditions),
    orderBy: [desc(transactions.date), desc(transactions.createdAt)],
  });

  if (rows.length === 0) return [];

  // Category Split transactions always have categoryId === null; only those need split lookup
  const nullCategoryTxIds = rows.filter((r) => r.categoryId === null).map((r) => r.id);
  const splitTxIds = new Set<string>();
  const CHUNK_SIZE = 500;
  for (let i = 0; i < nullCategoryTxIds.length; i += CHUNK_SIZE) {
    const chunk = nullCategoryTxIds.slice(i, i + CHUNK_SIZE);
    for (const s of workspace.listSplitsForTransactions(chunk)) {
      splitTxIds.add(s.transactionId);
    }
  }

  const categoryMap = workspace.getCategoryNameMap();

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

  for (const row of rows) {
    const trimmed = row.payee.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    const isSplit = row.categoryId === null && splitTxIds.has(row.id);

    const entry = seen.get(key);
    if (!entry) {
      if (seen.size >= limit) continue;
      const resolvedCategory = !isSplit;
      seen.set(key, {
        payee: trimmed,
        lastUsedDate: row.date,
        resolvedCategory,
        categoryId: resolvedCategory ? (row.categoryId ?? null) : null,
      });
      if (!resolvedCategory) unresolvedCount++;
    } else if (!entry.resolvedCategory && !isSplit) {
      entry.resolvedCategory = true;
      entry.categoryId = row.categoryId ?? null;
      unresolvedCount--;
    }

    if (seen.size >= limit && unresolvedCount === 0) {
      break;
    }
  }

  return Array.from(seen.values()).map((entry) => ({
    payee: entry.payee,
    categoryId: entry.categoryId,
    categoryName: entry.categoryId ? (categoryMap.get(entry.categoryId) ?? null) : null,
    lastUsedDate: entry.lastUsedDate,
  }));
}

export function getTransaction(workspace: MemberWorkspace, id: string): TransactionDetail {
  const row = workspace.findById(transactions, id);
  if (!row) {
    throw new DomainError('NOT_FOUND', 'Transaction not found');
  }
  return hydrateTransactions(workspace, [row])[0];
}

export function createTransaction(
  workspace: MemberWorkspace,
  input: CreateTransactionInput,
): TransactionDetail | TransferCreationResult | AccountSplitCreationResult {
  const now = new Date().toISOString();

  if (input.kind === 'account_split') {
    const { date, payee, notes, amountCents, categoryId, allocations } = input;

    validateAccountSplitAllocations(allocations, amountCents);

    const accountIds = allocations.map((a) => a.accountId);
    if (!workspace.allExist(accounts, accountIds)) {
      throw new DomainError('NOT_FOUND', 'One or more accounts were not found');
    }

    if (categoryId && !workspace.findById(categories, categoryId)) {
      throw new DomainError('NOT_FOUND', 'Category not found');
    }

    const createdIds: string[] = [];

    workspace.transaction((tx) => {
      for (const allocation of allocations) {
        const id = crypto.randomUUID();
        createdIds.push(id);
        tx.insert(transactions, {
          id,
          accountId: allocation.accountId,
          date,
          payee,
          notes: notes ?? null,
          amountCents: allocation.amountCents,
          categoryId: categoryId ?? null,
          isTransfer: false,
          transferPeerId: null,
          createdAt: now,
          updatedAt: now,
        });
      }
    });

    const createdRows = workspace.findAll(transactions, {
      where: inArray(transactions.id, createdIds),
    });
    const hydratedById = new Map(
      hydrateTransactions(workspace, createdRows).map((tx) => [tx.id, tx]),
    );

    return {
      transactions: createdIds.map((id) => hydratedById.get(id)!),
    };
  }

  if (input.kind === 'transfer') {
    const { fromAccountId, toAccountId, date, amountCents, payee, notes } = input;

    if (!Number.isInteger(amountCents) || amountCents <= 0) {
      throw new DomainError('VALIDATION', 'Transfer amount must be positive');
    }

    if (fromAccountId === toAccountId) {
      throw new DomainError('VALIDATION', 'Source and destination accounts must be different');
    }

    const fromAccount = workspace.findById(accounts, fromAccountId);
    const toAccount = workspace.findById(accounts, toAccountId);
    if (!fromAccount || !toAccount) {
      throw new DomainError('NOT_FOUND', 'Source or destination account not found');
    }

    const fromTxId = crypto.randomUUID();
    const toTxId = crypto.randomUUID();

    workspace.transaction((tx) => {
      tx.insert(transactions, {
        id: fromTxId,
        accountId: fromAccountId,
        date,
        payee: payee?.trim() || `Transfer to ${toAccount.name}`,
        notes: notes ?? null,
        amountCents: -amountCents,
        categoryId: null,
        isTransfer: true,
        transferPeerId: null,
        createdAt: now,
        updatedAt: now,
      });

      tx.insert(transactions, {
        id: toTxId,
        accountId: toAccountId,
        date,
        payee: payee?.trim() || `Transfer from ${fromAccount.name}`,
        notes: notes ?? null,
        amountCents,
        categoryId: null,
        isTransfer: true,
        transferPeerId: fromTxId,
        createdAt: now,
        updatedAt: now,
      });

      tx.updateById(transactions, fromTxId, { transferPeerId: toTxId });
    });

    const createdRows = workspace.findAll(transactions, {
      where: inArray(transactions.id, [fromTxId, toTxId]),
    });

    const hydrated = hydrateTransactions(workspace, createdRows);
    const fromCreated = hydrated.find((t) => t.id === fromTxId)!;
    const toCreated = hydrated.find((t) => t.id === toTxId)!;

    return { transaction: fromCreated, peerTransaction: toCreated };
  }

  // Standard transaction (single category or split)
  const { accountId, date, payee, notes, amountCents, categoryId, splits } = input;

  if (!Number.isInteger(amountCents) || amountCents === 0) {
    throw new DomainError('VALIDATION', 'Amount cannot be zero');
  }

  const hasSplits = Boolean(splits && splits.length > 0);
  if (hasSplits && splits) {
    validateSplits(splits, amountCents);
  }

  if (!workspace.findById(accounts, accountId)) {
    throw new DomainError('NOT_FOUND', 'Account not found');
  }

  if (hasSplits && splits) {
    if (!workspace.allExist(categories, splits.map((s) => s.categoryId))) {
      throw new DomainError('NOT_FOUND', 'One or more split categories were not found');
    }
  } else if (categoryId && !workspace.findById(categories, categoryId)) {
    throw new DomainError('NOT_FOUND', 'Category not found');
  }

  const id = crypto.randomUUID();

  workspace.transaction((tx) => {
    tx.insert(transactions, {
      id,
      accountId,
      date,
      payee,
      notes: notes ?? null,
      amountCents,
      categoryId: hasSplits ? null : (categoryId ?? null),
      isTransfer: false,
      transferPeerId: null,
      createdAt: now,
      updatedAt: now,
    });

    if (hasSplits && splits) {
      tx.replaceSplitsForTransaction(id, splits);
    }
  });

  const created = workspace.findById(transactions, id)!;
  return hydrateTransactions(workspace, [created])[0];
}

export function updateTransaction(
  workspace: MemberWorkspace,
  id: string,
  data: UpdateTransactionInput,
): TransactionDetail {
  const existing = workspace.findById(transactions, id);
  if (!existing) {
    throw new DomainError('NOT_FOUND', 'Transaction not found');
  }

  if (!hasPatchValues(data)) {
    return hydrateTransactions(workspace, [existing])[0];
  }

  if (data.amountCents !== undefined && (!Number.isInteger(data.amountCents) || data.amountCents === 0)) {
    throw new DomainError('VALIDATION', 'Amount cannot be zero');
  }

  if (data.accountId !== undefined && !workspace.findById(accounts, data.accountId)) {
    throw new DomainError('NOT_FOUND', 'Account not found');
  }

  const now = new Date().toISOString();

  // Transfer updates keep peer in sync and enforce transfer invariants
  if (existing.isTransfer) {
    if (data.categoryId !== undefined && data.categoryId !== null) {
      throw new DomainError('VALIDATION', 'Cannot assign a category to a transfer transaction');
    }
    if (data.splits !== undefined && data.splits.length > 0) {
      throw new DomainError('VALIDATION', 'Cannot add splits to a transfer transaction');
    }

    if (existing.transferPeerId && data.accountId !== undefined) {
      const peer = workspace.findById(transactions, existing.transferPeerId);
      if (peer && data.accountId === peer.accountId) {
        throw new DomainError('VALIDATION', 'Source and destination accounts must be different');
      }
    }

    workspace.transaction((tx) => {
      tx.updateById(transactions, id, {
        accountId: data.accountId ?? existing.accountId,
        date: data.date ?? existing.date,
        payee: data.payee ?? existing.payee,
        notes: data.notes !== undefined ? data.notes : existing.notes,
        amountCents: data.amountCents ?? existing.amountCents,
        updatedAt: now,
      });

      if (existing.transferPeerId) {
        const peerUpdates: {
          updatedAt: string;
          date?: string;
          notes?: string | null;
          amountCents?: number;
        } = {
          updatedAt: now,
        };
        if (data.date !== undefined) peerUpdates.date = data.date;
        if (data.notes !== undefined) peerUpdates.notes = data.notes;
        if (data.amountCents !== undefined) peerUpdates.amountCents = -data.amountCents;

        tx.updateById(transactions, existing.transferPeerId, peerUpdates);
      }
    });

    const updated = workspace.findById(transactions, id)!;
    return hydrateTransactions(workspace, [updated])[0];
  }

  // Standard transaction update
  const existingSplits = workspace.listSplitsForTransactions([id]);
  const effectiveAmount = data.amountCents ?? existing.amountCents;

  if (data.splits !== undefined) {
    if (data.splits.length === 1) {
      throw new DomainError(
        'VALIDATION',
        'A split transaction must have at least 2 splits (or clear splits)',
      );
    }
    if (data.splits.length >= 2) {
      validateSplits(data.splits, effectiveAmount);
      if (!workspace.allExist(categories, data.splits.map((s) => s.categoryId))) {
        throw new DomainError('NOT_FOUND', 'One or more split categories were not found');
      }
    } else if (data.categoryId && !workspace.findById(categories, data.categoryId)) {
      throw new DomainError('NOT_FOUND', 'Category not found');
    }
  } else {
    if (existingSplits.length > 0 && data.amountCents !== undefined) {
      const existingSum = existingSplits.reduce((acc, s) => acc + s.amountCents, 0);
      if (existingSum !== data.amountCents) {
        throw new DomainError(
          'VALIDATION',
          'Amount changed on a split transaction; please provide updated splits.',
        );
      }
    }
    if (data.categoryId && !workspace.findById(categories, data.categoryId)) {
      throw new DomainError('NOT_FOUND', 'Category not found');
    }
  }

  workspace.transaction((tx) => {
    const hasNewSplits = data.splits !== undefined && data.splits.length >= 2;
    const clearedSplits = data.splits !== undefined && data.splits.length === 0;
    const keepsExistingSplits = data.splits === undefined && existingSplits.length > 0;

    const nextCategoryId =
      hasNewSplits || keepsExistingSplits
        ? null
        : data.categoryId !== undefined
          ? data.categoryId
          : clearedSplits
            ? (data.categoryId ?? null)
            : existing.categoryId;

    tx.updateById(transactions, id, {
      accountId: data.accountId ?? existing.accountId,
      date: data.date ?? existing.date,
      payee: data.payee ?? existing.payee,
      notes: data.notes !== undefined ? data.notes : existing.notes,
      amountCents: effectiveAmount,
      categoryId: nextCategoryId,
      updatedAt: now,
    });

    if (data.splits !== undefined) {
      tx.replaceSplitsForTransaction(id, data.splits);
    }
  });

  const updated = workspace.findById(transactions, id)!;
  return hydrateTransactions(workspace, [updated])[0];
}

export function deleteTransaction(
  workspace: MemberWorkspace,
  id: string,
): DeleteTransactionResult {
  const existing = workspace.findById(transactions, id);
  if (!existing) {
    throw new DomainError('NOT_FOUND', 'Transaction not found');
  }

  workspace.transaction((tx) => {
    if (existing.isTransfer && existing.transferPeerId) {
      // Clear self-referencing FK before deleting both rows
      const pair = inArray(transactions.id, [id, existing.transferPeerId]);
      tx.updateWhere(transactions, pair, { transferPeerId: null });
      tx.deleteWhere(transactions, pair);
    } else {
      tx.deleteById(transactions, id);
    }
  });

  return { deleted: true, id, deletedPeerId: existing.transferPeerId ?? null };
}

export function bulkMutateTransactions(
  workspace: MemberWorkspace,
  input: BulkTransactionsInput,
): BulkTransactionsResult {
  const uniqueIds = Array.from(new Set(input.transactionIds));
  if (uniqueIds.length === 0) {
    throw new DomainError('VALIDATION', 'Select at least one transaction');
  }

  const foundRows = workspace.findAll(transactions, {
    where: inArray(transactions.id, uniqueIds),
  });
  if (foundRows.length !== uniqueIds.length) {
    throw new DomainError('NOT_FOUND', 'One or more transactions were not found');
  }

  const now = new Date().toISOString();

  if (input.action === 'categorize') {
    let targetCategoryKind: 'expense' | 'income' | null = null;
    if (input.categoryId !== null) {
      const targetCategory = workspace.findById(categories, input.categoryId);
      if (!targetCategory) {
        throw new DomainError('NOT_FOUND', 'Category not found');
      }
      const targetGroup = workspace.findById(categoryGroups, targetCategory.groupId);
      if (!targetGroup) {
        throw new DomainError('NOT_FOUND', 'Category group not found');
      }
      targetCategoryKind = targetGroup.kind;
    }

    const splitRows = workspace.listSplitsForTransactions(uniqueIds);
    const splitTxIds = new Set(splitRows.map((s) => s.transactionId));

    const eligibleRows: (typeof transactions.$inferSelect)[] = [];
    let skippedTransferCount = 0;
    let skippedSplitCount = 0;

    for (const row of foundRows) {
      if (row.isTransfer) {
        skippedTransferCount++;
      } else if (splitTxIds.has(row.id)) {
        skippedSplitCount++;
      } else {
        eligibleRows.push(row);
      }
    }

    if (input.categoryId !== null && eligibleRows.length > 0) {
      const hasExpense = eligibleRows.some((r) => r.amountCents < 0);
      const hasIncome = eligibleRows.some((r) => r.amountCents > 0);
      if (hasExpense && hasIncome) {
        throw new DomainError(
          'VALIDATION',
          'Select only expenses or only income to bulk-categorize',
        );
      }
      if (hasExpense && targetCategoryKind !== 'expense') {
        throw new DomainError(
          'VALIDATION',
          'Expense transactions must use an expense category',
        );
      }
      if (hasIncome && targetCategoryKind !== 'income') {
        throw new DomainError(
          'VALIDATION',
          'Income transactions must use an income category',
        );
      }
    }

    if (eligibleRows.length > 0) {
      const eligibleIds = eligibleRows.map((r) => r.id);
      workspace.transaction((tx) => {
        tx.updateWhere(transactions, inArray(transactions.id, eligibleIds), {
          categoryId: input.categoryId,
          updatedAt: now,
        });
      });
    }

    return {
      action: 'categorize',
      updatedCount: eligibleRows.length,
      skippedTransferCount,
      skippedSplitCount,
    };
  }

  if (input.action === 'change_account') {
    if (!workspace.findById(accounts, input.accountId)) {
      throw new DomainError('NOT_FOUND', 'Account not found');
    }

    const eligibleIds: string[] = [];
    let skippedTransferCount = 0;

    for (const row of foundRows) {
      if (row.isTransfer) {
        skippedTransferCount++;
      } else {
        eligibleIds.push(row.id);
      }
    }

    if (eligibleIds.length > 0) {
      workspace.transaction((tx) => {
        tx.updateWhere(transactions, inArray(transactions.id, eligibleIds), {
          accountId: input.accountId,
          updatedAt: now,
        });
      });
    }

    return {
      action: 'change_account',
      updatedCount: eligibleIds.length,
      skippedTransferCount,
    };
  }

  // action === 'delete'
  const selectedSet = new Set(uniqueIds);
  const peerIdsToDelete = new Set<string>();
  for (const row of foundRows) {
    if (row.isTransfer && row.transferPeerId && !selectedSet.has(row.transferPeerId)) {
      peerIdsToDelete.add(row.transferPeerId);
    }
  }

  const allIdsToDelete = [...uniqueIds, ...peerIdsToDelete];
  workspace.transaction((tx) => {
    const targetCondition = inArray(transactions.id, allIdsToDelete);
    tx.updateWhere(transactions, targetCondition, { transferPeerId: null });
    tx.deleteWhere(transactions, targetCondition);
  });

  return {
    action: 'delete',
    deletedCount: allIdsToDelete.length,
    deletedPeerCount: peerIdsToDelete.size,
  };
}

export function createAccount(
  workspace: MemberWorkspace,
  input: CreateAccountInput,
): AccountWithBalance {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  workspace.insert(accounts, {
    id,
    name: input.name,
    type: input.type,
    openingBalanceCents: input.openingBalanceCents,
    openingBalanceDate: input.openingBalanceDate,
    isArchived: false,
    createdAt: now,
  });

  return workspace.getAccountWithBalance(id)!;
}

export function updateAccount(
  workspace: MemberWorkspace,
  id: string,
  input: UpdateAccountInput,
): AccountWithBalance {
  const existing = workspace.findById(accounts, id);
  if (!existing) {
    throw new DomainError('NOT_FOUND', 'Account not found');
  }

  if (hasPatchValues(input)) {
    workspace.updateById(accounts, id, input);
  }

  return workspace.getAccountWithBalance(id)!;
}

export function deleteAccount(
  workspace: MemberWorkspace,
  id: string,
): DeleteAccountResult {
  const existing = workspace.findById(accounts, id);
  if (!existing) {
    throw new DomainError('NOT_FOUND', 'Account not found');
  }

  workspace.transaction((tx) => {
    // Convert surviving transfer peers in other accounts to normal transactions
    // so they are not left orphaned with isTransfer=true and transferPeerId=null.
    const transferPeers = tx
      .findAll(transactions, {
        where: and(
          eq(transactions.accountId, id),
          eq(transactions.isTransfer, true),
          isNotNull(transactions.transferPeerId),
        ),
      })
      .map((r) => r.transferPeerId)
      .filter((peerId): peerId is string => Boolean(peerId));

    if (transferPeers.length > 0) {
      tx.updateWhere(transactions, inArray(transactions.id, transferPeers), {
        isTransfer: false,
        transferPeerId: null,
      });
    }

    tx.deleteById(accounts, id);
  });

  return { deleted: true, id };
}
