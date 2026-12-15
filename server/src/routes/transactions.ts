import crypto from 'node:crypto';
import { Hono } from 'hono';
import { and, desc, eq, gte, inArray, lte, or, sql, type SQL } from 'drizzle-orm';
import {
  createTransactionSchema,
  updateTransactionSchema,
  type TransactionDetail,
  type TransactionSplit,
} from '@budgetapp/shared';
import type { AppDatabase } from '../db/index.js';
import { accounts, categories, transactions, transactionSplits } from '../db/schema.js';
import { hasPatchValues, parseJsonBody } from '../lib/http.js';
import type { AppEnv } from '../middleware/auth.js';
import { uncategorizedTransactionCondition } from '../services/transactionQueries.js';

export function hydrateTransactions(
  db: AppDatabase,
  memberId: string,
  rows: (typeof transactions.$inferSelect)[],
): TransactionDetail[] {
  if (rows.length === 0) return [];

  const txIds = rows.map((r) => r.id);
  const allAccounts = db.select().from(accounts).where(eq(accounts.memberId, memberId)).all();
  const accountMap = new Map(allAccounts.map((a) => [a.id, a.name]));

  const allCategories = db.select().from(categories).where(eq(categories.memberId, memberId)).all();
  const categoryMap = new Map(allCategories.map((c) => [c.id, c.name]));

  const splitRows = db
    .select()
    .from(transactionSplits)
    .where(inArray(transactionSplits.transactionId, txIds))
    .all();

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
    const peerRows = db
      .select({ id: transactions.id, accountId: transactions.accountId })
      .from(transactions)
      .where(and(eq(transactions.memberId, memberId), inArray(transactions.id, peerIds)))
      .all();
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

export function createTransactionsRoutes(db: AppDatabase) {
  const app = new Hono<AppEnv>();

  app.get('/', (c) => {
    const memberId = c.get('member').id;
    const month = c.req.query('month');
    const accountId = c.req.query('accountId');
    const categoryId = c.req.query('categoryId');
    const search = c.req.query('search')?.trim();
    const uncategorizedOnly = c.req.query('uncategorizedOnly') === 'true';
    const transfersOnly = c.req.query('transfersOnly') === 'true';
    const rawLimit = Number(c.req.query('limit') ?? 100);
    const limit = Math.max(1, Math.min(Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : 100, 500));
    const rawOffset = Number(c.req.query('offset') ?? 0);
    const offset = Math.max(Number.isFinite(rawOffset) ? rawOffset : 0, 0);

    const conditions: (SQL | undefined)[] = [eq(transactions.memberId, memberId)];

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

    const totalRow = db
      .select({ count: sql<number>`COUNT(*)` })
      .from(transactions)
      .where(whereClause)
      .get();

    const rows = db
      .select()
      .from(transactions)
      .where(whereClause)
      .orderBy(desc(transactions.date), desc(transactions.createdAt))
      .limit(limit)
      .offset(offset)
      .all();

    return c.json({
      transactions: hydrateTransactions(db, memberId, rows),
      total: Number(totalRow?.count ?? 0),
    });
  });

  app.get('/:id', (c) => {
    const memberId = c.get('member').id;
    const id = c.req.param('id');
    const row = db
      .select()
      .from(transactions)
      .where(and(eq(transactions.id, id), eq(transactions.memberId, memberId)))
      .get();
    if (!row) return c.json({ error: 'Transaction not found' }, 404);
    return c.json(hydrateTransactions(db, memberId, [row])[0]);
  });

  app.post('/', async (c) => {
    const memberId = c.get('member').id;
    const parsed = await parseJsonBody(c, createTransactionSchema);
    if (!parsed.ok) return parsed.response;

    const now = new Date().toISOString();

    if (parsed.data.kind === 'transfer') {
      const { fromAccountId, toAccountId, date, amountCents, payee, notes } = parsed.data;
      const fromAccount = db
        .select()
        .from(accounts)
        .where(and(eq(accounts.id, fromAccountId), eq(accounts.memberId, memberId)))
        .get();
      const toAccount = db
        .select()
        .from(accounts)
        .where(and(eq(accounts.id, toAccountId), eq(accounts.memberId, memberId)))
        .get();

      if (!fromAccount || !toAccount) {
        return c.json({ error: 'Source or destination account not found' }, 404);
      }

      const fromTxId = crypto.randomUUID();
      const toTxId = crypto.randomUUID();

      db.transaction((tx) => {
        tx.insert(transactions)
          .values({
            id: fromTxId,
            memberId,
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
          })
          .run();

        tx.insert(transactions)
          .values({
            id: toTxId,
            memberId,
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
          })
          .run();

        tx.update(transactions)
          .set({ transferPeerId: toTxId })
          .where(and(eq(transactions.id, fromTxId), eq(transactions.memberId, memberId)))
          .run();
      });

      const createdRows = db
        .select()
        .from(transactions)
        .where(
          and(eq(transactions.memberId, memberId), inArray(transactions.id, [fromTxId, toTxId])),
        )
        .all();

      const hydrated = hydrateTransactions(db, memberId, createdRows);
      const fromCreated = hydrated.find((t) => t.id === fromTxId)!;
      const toCreated = hydrated.find((t) => t.id === toTxId)!;

      return c.json({ transaction: fromCreated, peerTransaction: toCreated }, 201);
    }

    // Standard transaction (single category or split)
    const { accountId, date, payee, notes, amountCents, categoryId, splits } = parsed.data;
    const account = db
      .select()
      .from(accounts)
      .where(and(eq(accounts.id, accountId), eq(accounts.memberId, memberId)))
      .get();
    if (!account) return c.json({ error: 'Account not found' }, 404);

    const hasSplits = Boolean(splits && splits.length >= 2);
    if (hasSplits && splits) {
      const splitCatIds = Array.from(new Set(splits.map((s) => s.categoryId)));
      const foundCats = db
        .select({ id: categories.id })
        .from(categories)
        .where(and(eq(categories.memberId, memberId), inArray(categories.id, splitCatIds)))
        .all();
      if (foundCats.length !== splitCatIds.length) {
        return c.json({ error: 'One or more split categories were not found' }, 404);
      }
    } else if (categoryId) {
      const cat = db
        .select({ id: categories.id })
        .from(categories)
        .where(and(eq(categories.id, categoryId), eq(categories.memberId, memberId)))
        .get();
      if (!cat) return c.json({ error: 'Category not found' }, 404);
    }

    const id = crypto.randomUUID();

    db.transaction((tx) => {
      tx.insert(transactions)
        .values({
          id,
          memberId,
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
        })
        .run();

      if (hasSplits && splits) {
        for (const s of splits) {
          tx.insert(transactionSplits)
            .values({
              id: crypto.randomUUID(),
              transactionId: id,
              categoryId: s.categoryId,
              amountCents: s.amountCents,
              memo: s.memo ?? null,
            })
            .run();
        }
      }
    });

    const created = db
      .select()
      .from(transactions)
      .where(and(eq(transactions.id, id), eq(transactions.memberId, memberId)))
      .get()!;
    return c.json(hydrateTransactions(db, memberId, [created])[0], 201);
  });

  app.patch('/:id', async (c) => {
    const memberId = c.get('member').id;
    const id = c.req.param('id');
    const existing = db
      .select()
      .from(transactions)
      .where(and(eq(transactions.id, id), eq(transactions.memberId, memberId)))
      .get();
    if (!existing) return c.json({ error: 'Transaction not found' }, 404);

    const parsed = await parseJsonBody(c, updateTransactionSchema);
    if (!parsed.ok) return parsed.response;

    const now = new Date().toISOString();
    const data = parsed.data;

    if (!hasPatchValues(data)) {
      return c.json(hydrateTransactions(db, memberId, [existing])[0]);
    }

    if (data.accountId !== undefined) {
      const account = db
        .select({ id: accounts.id })
        .from(accounts)
        .where(and(eq(accounts.id, data.accountId), eq(accounts.memberId, memberId)))
        .get();
      if (!account) return c.json({ error: 'Account not found' }, 404);
    }

    // Transfer updates keep peer in sync and enforce transfer invariants
    if (existing.isTransfer) {
      if (existing.transferPeerId && data.accountId !== undefined) {
        const peer = db
          .select({ id: transactions.id, accountId: transactions.accountId })
          .from(transactions)
          .where(
            and(eq(transactions.id, existing.transferPeerId), eq(transactions.memberId, memberId)),
          )
          .get();
        if (peer && data.accountId === peer.accountId) {
          return c.json({ error: 'Source and destination accounts must be different' }, 400);
        }
      }

      db.transaction((tx) => {
        tx.update(transactions)
          .set({
            accountId: data.accountId ?? existing.accountId,
            date: data.date ?? existing.date,
            payee: data.payee ?? existing.payee,
            notes: data.notes !== undefined ? data.notes : existing.notes,
            amountCents: data.amountCents ?? existing.amountCents,
            updatedAt: now,
          })
          .where(and(eq(transactions.id, id), eq(transactions.memberId, memberId)))
          .run();

        if (existing.transferPeerId) {
          const peerUpdates: Partial<typeof transactions.$inferInsert> = {
            updatedAt: now,
          };
          if (data.date !== undefined) peerUpdates.date = data.date;
          if (data.notes !== undefined) peerUpdates.notes = data.notes;
          if (data.amountCents !== undefined) peerUpdates.amountCents = -data.amountCents;

          tx.update(transactions)
            .set(peerUpdates)
            .where(
              and(
                eq(transactions.id, existing.transferPeerId),
                eq(transactions.memberId, memberId),
              ),
            )
            .run();
        }
      });

      const updated = db
        .select()
        .from(transactions)
        .where(and(eq(transactions.id, id), eq(transactions.memberId, memberId)))
        .get()!;
      return c.json(hydrateTransactions(db, memberId, [updated])[0]);
    }

    // Validate referenced categories for standard transaction updates
    if (data.splits && data.splits.length >= 2) {
      const splitCatIds = Array.from(new Set(data.splits.map((s) => s.categoryId)));
      const foundCats = db
        .select({ id: categories.id })
        .from(categories)
        .where(and(eq(categories.memberId, memberId), inArray(categories.id, splitCatIds)))
        .all();
      if (foundCats.length !== splitCatIds.length) {
        return c.json({ error: 'One or more split categories were not found' }, 404);
      }
    } else if (data.categoryId) {
      const cat = db
        .select({ id: categories.id })
        .from(categories)
        .where(and(eq(categories.id, data.categoryId), eq(categories.memberId, memberId)))
        .get();
      if (!cat) return c.json({ error: 'Category not found' }, 404);
    }

    // Standard transaction update
    const existingSplits = db
      .select()
      .from(transactionSplits)
      .where(eq(transactionSplits.transactionId, id))
      .all();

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

    db.transaction((tx) => {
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

      tx.update(transactions)
        .set({
          accountId: data.accountId ?? existing.accountId,
          date: data.date ?? existing.date,
          payee: data.payee ?? existing.payee,
          notes: data.notes !== undefined ? data.notes : existing.notes,
          amountCents: effectiveAmount,
          categoryId: nextCategoryId,
          updatedAt: now,
        })
        .where(and(eq(transactions.id, id), eq(transactions.memberId, memberId)))
        .run();

      if (data.splits !== undefined) {
        tx.delete(transactionSplits).where(eq(transactionSplits.transactionId, id)).run();
        for (const s of data.splits) {
          tx.insert(transactionSplits)
            .values({
              id: crypto.randomUUID(),
              transactionId: id,
              categoryId: s.categoryId,
              amountCents: s.amountCents,
              memo: s.memo ?? null,
            })
            .run();
        }
      }
    });

    const updated = db
      .select()
      .from(transactions)
      .where(and(eq(transactions.id, id), eq(transactions.memberId, memberId)))
      .get()!;
    return c.json(hydrateTransactions(db, memberId, [updated])[0]);
  });

  app.delete('/:id', (c) => {
    const memberId = c.get('member').id;
    const id = c.req.param('id');
    const existing = db
      .select()
      .from(transactions)
      .where(and(eq(transactions.id, id), eq(transactions.memberId, memberId)))
      .get();
    if (!existing) return c.json({ error: 'Transaction not found' }, 404);

    db.transaction((tx) => {
      if (existing.isTransfer && existing.transferPeerId) {
        // Clear self-referencing FK before deleting both rows
        tx.update(transactions)
          .set({ transferPeerId: null })
          .where(
            and(
              eq(transactions.memberId, memberId),
              inArray(transactions.id, [id, existing.transferPeerId]),
            ),
          )
          .run();
        tx.delete(transactions)
          .where(
            and(
              eq(transactions.memberId, memberId),
              inArray(transactions.id, [id, existing.transferPeerId]),
            ),
          )
          .run();
      } else {
        tx.delete(transactions)
          .where(and(eq(transactions.id, id), eq(transactions.memberId, memberId)))
          .run();
      }
    });

    return c.json({ deleted: true, id, deletedPeerId: existing.transferPeerId ?? null });
  });

  return app;
}
