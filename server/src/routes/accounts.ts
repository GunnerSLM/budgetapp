import crypto from 'node:crypto';
import { Hono } from 'hono';
import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import {
  createAccountSchema,
  updateAccountSchema,
  type AccountWithBalance,
} from '@budgetapp/shared';
import type { AppDatabase } from '../db/index.js';
import { accounts, transactions } from '../db/schema.js';
import { hasPatchValues, parseJsonBody } from '../lib/http.js';
import type { AppEnv } from '../middleware/auth.js';

function getAccountWithBalanceById(
  db: AppDatabase,
  memberId: string,
  id: string,
): AccountWithBalance | null {
  const r = db
    .select({
      id: accounts.id,
      name: accounts.name,
      type: accounts.type,
      openingBalanceCents: accounts.openingBalanceCents,
      openingBalanceDate: accounts.openingBalanceDate,
      isArchived: accounts.isArchived,
      createdAt: accounts.createdAt,
      txSum: sql<number>`COALESCE(SUM(${transactions.amountCents}), 0)`,
      lastTransactionDate: sql<string | null>`MAX(${transactions.date})`,
      transactionCount: sql<number>`COUNT(${transactions.id})`,
    })
    .from(accounts)
    .leftJoin(
      transactions,
      and(eq(transactions.accountId, accounts.id), eq(transactions.memberId, memberId)),
    )
    .where(and(eq(accounts.id, id), eq(accounts.memberId, memberId)))
    .groupBy(accounts.id)
    .get();

  if (!r) return null;

  return {
    id: r.id,
    name: r.name,
    type: r.type,
    openingBalanceCents: r.openingBalanceCents,
    openingBalanceDate: r.openingBalanceDate,
    isArchived: r.isArchived,
    createdAt: r.createdAt,
    balanceCents: r.openingBalanceCents + Number(r.txSum ?? 0),
    lastTransactionDate: r.lastTransactionDate ?? null,
    transactionCount: Number(r.transactionCount ?? 0),
  };
}

function getAccountsWithBalances(
  db: AppDatabase,
  memberId: string,
  includeArchived: boolean,
): AccountWithBalance[] {
  const whereClause = includeArchived
    ? eq(accounts.memberId, memberId)
    : and(eq(accounts.memberId, memberId), eq(accounts.isArchived, false));

  const rows = db
    .select({
      id: accounts.id,
      name: accounts.name,
      type: accounts.type,
      openingBalanceCents: accounts.openingBalanceCents,
      openingBalanceDate: accounts.openingBalanceDate,
      isArchived: accounts.isArchived,
      createdAt: accounts.createdAt,
      txSum: sql<number>`COALESCE(SUM(${transactions.amountCents}), 0)`,
      lastTransactionDate: sql<string | null>`MAX(${transactions.date})`,
      transactionCount: sql<number>`COUNT(${transactions.id})`,
    })
    .from(accounts)
    .leftJoin(
      transactions,
      and(eq(transactions.accountId, accounts.id), eq(transactions.memberId, memberId)),
    )
    .where(whereClause)
    .groupBy(accounts.id)
    .all();

  return rows
    .map((r) => ({
      id: r.id,
      name: r.name,
      type: r.type,
      openingBalanceCents: r.openingBalanceCents,
      openingBalanceDate: r.openingBalanceDate,
      isArchived: r.isArchived,
      createdAt: r.createdAt,
      balanceCents: r.openingBalanceCents + Number(r.txSum ?? 0),
      lastTransactionDate: r.lastTransactionDate ?? null,
      transactionCount: Number(r.transactionCount ?? 0),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function createAccountsRoutes(db: AppDatabase) {
  const app = new Hono<AppEnv>();

  app.get('/', (c) => {
    const memberId = c.get('member').id;
    const includeArchived = c.req.query('includeArchived') === 'true';
    return c.json(getAccountsWithBalances(db, memberId, includeArchived));
  });

  app.post('/', async (c) => {
    const memberId = c.get('member').id;
    const parsed = await parseJsonBody(c, createAccountSchema);
    if (!parsed.ok) return parsed.response;

    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    db.insert(accounts)
      .values({
        id,
        memberId,
        name: parsed.data.name,
        type: parsed.data.type,
        openingBalanceCents: parsed.data.openingBalanceCents,
        openingBalanceDate: parsed.data.openingBalanceDate,
        isArchived: false,
        createdAt: now,
      })
      .run();

    const created = getAccountWithBalanceById(db, memberId, id);
    return c.json(created, 201);
  });

  app.patch('/:id', async (c) => {
    const memberId = c.get('member').id;
    const id = c.req.param('id');
    const existing = db
      .select()
      .from(accounts)
      .where(and(eq(accounts.id, id), eq(accounts.memberId, memberId)))
      .get();
    if (!existing) {
      return c.json({ error: 'Account not found' }, 404);
    }

    const parsed = await parseJsonBody(c, updateAccountSchema);
    if (!parsed.ok) return parsed.response;

    if (hasPatchValues(parsed.data)) {
      db.update(accounts)
        .set(parsed.data)
        .where(and(eq(accounts.id, id), eq(accounts.memberId, memberId)))
        .run();
    }

    const updated = getAccountWithBalanceById(db, memberId, id);
    return c.json(updated);
  });

  app.delete('/:id', (c) => {
    const memberId = c.get('member').id;
    const id = c.req.param('id');
    const existing = db
      .select()
      .from(accounts)
      .where(and(eq(accounts.id, id), eq(accounts.memberId, memberId)))
      .get();
    if (!existing) {
      return c.json({ error: 'Account not found' }, 404);
    }

    db.transaction((tx) => {
      // Convert surviving transfer peers in other accounts to normal transactions
      // so they are not left orphaned with isTransfer=true and transferPeerId=null.
      const transferPeers = tx
        .select({ peerId: transactions.transferPeerId })
        .from(transactions)
        .where(
          and(
            eq(transactions.memberId, memberId),
            eq(transactions.accountId, id),
            eq(transactions.isTransfer, true),
            isNotNull(transactions.transferPeerId),
          ),
        )
        .all()
        .map((r) => r.peerId)
        .filter((peerId): peerId is string => Boolean(peerId));

      if (transferPeers.length > 0) {
        tx.update(transactions)
          .set({ isTransfer: false, transferPeerId: null })
          .where(and(eq(transactions.memberId, memberId), inArray(transactions.id, transferPeers)))
          .run();
      }

      tx.delete(accounts)
        .where(and(eq(accounts.id, id), eq(accounts.memberId, memberId)))
        .run();
    });

    return c.json({ deleted: true, id });
  });

  return app;
}
