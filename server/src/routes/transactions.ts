import crypto from 'node:crypto';
import { Hono } from 'hono';
import { and, desc, eq, gte, inArray, lte, or, sql, type SQL } from 'drizzle-orm';
import {
  createTransactionSchema,
  updateTransactionSchema,
  type TransactionDetail,
  type TransactionSplit,
} from '@budgetapp/shared';
import { accounts, categories, transactions } from '../db/schema.js';
import { hasPatchValues, parseJsonBody } from '../lib/http.js';
import type { AppEnv } from '../middleware/auth.js';
import type { MemberWorkspace } from '../services/memberWorkspace.js';
import { uncategorizedTransactionCondition } from '../services/transactionQueries.js';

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

export function createTransactionsRoutes() {
  const app = new Hono<AppEnv>();

  app.get('/', (c) => {
    const ws = c.get('workspace');
    const month = c.req.query('month');
    const accountId = c.req.query('accountId');
    const categoryId = c.req.query('categoryId');
    const search = c.req.query('search')?.trim();
    const uncategorizedOnly = c.req.query('uncategorizedOnly') === 'true';
    const transfersOnly = c.req.query('transfersOnly') === 'true';
    const rawLimit = Number(c.req.query('limit') ?? 100);
    const limit = Math.max(
      1,
      Math.min(Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : 100, 500),
    );
    const rawOffset = Number(c.req.query('offset') ?? 0);
    const offset = Math.max(Number.isFinite(rawOffset) ? rawOffset : 0, 0);

    const conditions: (SQL | undefined)[] = [];

    if (month && /^\d{4}-\d{2}$/.test(month)) {
      conditions.push(gte(transactions.date, `${month}-01`));
      conditions.push(lte(transactions.date, `${month}-31`));
    }

    if (accountId) {
      conditions.push(eq(transactions.accountId, accountId));
    }

    if (transfersOnly) {
      conditions.push(eq(transactions.isTransfer, true));
    }

    if (uncategorizedOnly) {
      conditions.push(uncategorizedTransactionCondition());
    }

    if (categoryId) {
      conditions.push(
        or(
          eq(transactions.categoryId, categoryId),
          sql`EXISTS (SELECT 1 FROM transaction_splits WHERE transaction_splits.transaction_id = ${transactions.id} AND transaction_splits.category_id = ${categoryId})`,
        ),
      );
    }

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

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const total = ws.count(transactions, whereClause);
    const rows = ws.findAll(transactions, {
      where: whereClause,
      orderBy: [desc(transactions.date), desc(transactions.createdAt)],
      limit,
      offset,
    });

    return c.json({
      transactions: hydrateTransactions(ws, rows),
      total,
    });
  });

  app.get('/:id', (c) => {
    const ws = c.get('workspace');
    const id = c.req.param('id');
    const row = ws.findById(transactions, id);
    if (!row) return c.json({ error: 'Transaction not found' }, 404);
    return c.json(hydrateTransactions(ws, [row])[0]);
  });

  app.post('/', async (c) => {
    const ws = c.get('workspace');
    const parsed = await parseJsonBody(c, createTransactionSchema);
    if (!parsed.ok) return parsed.response;

    const now = new Date().toISOString();

    if (parsed.data.kind === 'transfer') {
      const { fromAccountId, toAccountId, date, amountCents, payee, notes } = parsed.data;
      const fromAccount = ws.findById(accounts, fromAccountId);
      const toAccount = ws.findById(accounts, toAccountId);

      if (!fromAccount || !toAccount) {
        return c.json({ error: 'Source or destination account not found' }, 404);
      }

      const fromTxId = crypto.randomUUID();
      const toTxId = crypto.randomUUID();

      ws.transaction((tx) => {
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
          amountCents: amountCents,
          categoryId: null,
          isTransfer: true,
          transferPeerId: fromTxId,
          createdAt: now,
          updatedAt: now,
        });

        tx.updateById(transactions, fromTxId, { transferPeerId: toTxId });
      });

      const createdRows = ws.findAll(transactions, {
        where: inArray(transactions.id, [fromTxId, toTxId]),
      });

      const hydrated = hydrateTransactions(ws, createdRows);
      const fromCreated = hydrated.find((t) => t.id === fromTxId)!;
      const toCreated = hydrated.find((t) => t.id === toTxId)!;

      return c.json({ transaction: fromCreated, peerTransaction: toCreated }, 201);
    }

    // Standard transaction (single category or split)
    const { accountId, date, payee, notes, amountCents, categoryId, splits } = parsed.data;
    if (!ws.findById(accounts, accountId)) {
      return c.json({ error: 'Account not found' }, 404);
    }

    const hasSplits = Boolean(splits && splits.length >= 2);
    if (hasSplits && splits) {
      if (!ws.allExist(categories, splits.map((s) => s.categoryId))) {
        return c.json({ error: 'One or more split categories were not found' }, 404);
      }
    } else if (categoryId && !ws.findById(categories, categoryId)) {
      return c.json({ error: 'Category not found' }, 404);
    }

    const id = crypto.randomUUID();

    ws.transaction((tx) => {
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

    const created = ws.findById(transactions, id)!;
    return c.json(hydrateTransactions(ws, [created])[0], 201);
  });

  app.patch('/:id', async (c) => {
    const ws = c.get('workspace');
    const id = c.req.param('id');
    const existing = ws.findById(transactions, id);
    if (!existing) return c.json({ error: 'Transaction not found' }, 404);

    const parsed = await parseJsonBody(c, updateTransactionSchema);
    if (!parsed.ok) return parsed.response;

    const now = new Date().toISOString();
    const data = parsed.data;

    if (!hasPatchValues(data)) {
      return c.json(hydrateTransactions(ws, [existing])[0]);
    }

    if (data.accountId !== undefined && !ws.findById(accounts, data.accountId)) {
      return c.json({ error: 'Account not found' }, 404);
    }

    // Transfer updates keep peer in sync and enforce transfer invariants
    if (existing.isTransfer) {
      if (existing.transferPeerId && data.accountId !== undefined) {
        const peer = ws.findById(transactions, existing.transferPeerId);
        if (peer && data.accountId === peer.accountId) {
          return c.json({ error: 'Source and destination accounts must be different' }, 400);
        }
      }

      ws.transaction((tx) => {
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

      const updated = ws.findById(transactions, id)!;
      return c.json(hydrateTransactions(ws, [updated])[0]);
    }

    // Validate referenced categories for standard transaction updates
    if (data.splits && data.splits.length >= 2) {
      if (!ws.allExist(categories, data.splits.map((s) => s.categoryId))) {
        return c.json({ error: 'One or more split categories were not found' }, 404);
      }
    } else if (data.categoryId && !ws.findById(categories, data.categoryId)) {
      return c.json({ error: 'Category not found' }, 404);
    }

    // Standard transaction update
    const existingSplits = ws.listSplitsForTransactions([id]);
    const effectiveAmount = data.amountCents ?? existing.amountCents;

    if (data.splits !== undefined) {
      if (data.splits.length >= 2) {
        const sum = data.splits.reduce((acc, s) => acc + s.amountCents, 0);
        if (sum !== effectiveAmount) {
          return c.json(
            {
              error: `Split amounts (${sum}) must sum to transaction amount (${effectiveAmount})`,
            },
            400,
          );
        }
      }
    } else if (existingSplits.length > 0 && data.amountCents !== undefined) {
      const existingSum = existingSplits.reduce((acc, s) => acc + s.amountCents, 0);
      if (existingSum !== data.amountCents) {
        return c.json(
          { error: 'Amount changed on a split transaction; please provide updated splits.' },
          400,
        );
      }
    }

    ws.transaction((tx) => {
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

    const updated = ws.findById(transactions, id)!;
    return c.json(hydrateTransactions(ws, [updated])[0]);
  });

  app.delete('/:id', (c) => {
    const ws = c.get('workspace');
    const id = c.req.param('id');
    const existing = ws.findById(transactions, id);
    if (!existing) return c.json({ error: 'Transaction not found' }, 404);

    ws.transaction((tx) => {
      if (existing.isTransfer && existing.transferPeerId) {
        // Clear self-referencing FK before deleting both rows
        const pair = inArray(transactions.id, [id, existing.transferPeerId]);
        tx.updateWhere(transactions, pair, { transferPeerId: null });
        tx.deleteWhere(transactions, pair);
      } else {
        tx.deleteById(transactions, id);
      }
    });

    return c.json({ deleted: true, id, deletedPeerId: existing.transferPeerId ?? null });
  });

  return app;
}
