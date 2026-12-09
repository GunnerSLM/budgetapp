import crypto from 'node:crypto';
import { Hono } from 'hono';
import { asc, eq } from 'drizzle-orm';
import {
  createRecurringSchema,
  logRecurringSchema,
  updateRecurringSchema,
} from '@budgetapp/shared';
import type { AppDatabase } from '../db/index.js';
import { accounts, categories, recurringItems, transactions } from '../db/schema.js';
import { hasPatchValues, parseJsonBody } from '../lib/http.js';
import { advanceDueDate, hydrateRecurringItems } from '../services/recurringService.js';
import { hydrateTransactions } from './transactions.js';

export function createRecurringRoutes(db: AppDatabase) {
  const app = new Hono();

  app.get('/', (c) => {
    const rows = db
      .select()
      .from(recurringItems)
      .orderBy(asc(recurringItems.nextDueDate), asc(recurringItems.name))
      .all();
    return c.json(hydrateRecurringItems(db, rows));
  });

  app.post('/', async (c) => {
    const parsed = await parseJsonBody(c, createRecurringSchema);
    if (!parsed.ok) return parsed.response;

    const account = db
      .select({ id: accounts.id })
      .from(accounts)
      .where(eq(accounts.id, parsed.data.accountId))
      .get();
    if (!account) return c.json({ error: 'Account not found' }, 404);

    const category = db
      .select({ id: categories.id })
      .from(categories)
      .where(eq(categories.id, parsed.data.categoryId))
      .get();
    if (!category) return c.json({ error: 'Category not found' }, 404);

    const id = crypto.randomUUID();
    const inserted = db
      .insert(recurringItems)
      .values({
        id,
        name: parsed.data.name,
        payeePattern: parsed.data.payeePattern,
        accountId: parsed.data.accountId,
        categoryId: parsed.data.categoryId,
        amountCents: parsed.data.amountCents,
        cadence: parsed.data.cadence,
        nextDueDate: parsed.data.nextDueDate,
        isActive: parsed.data.isActive,
      })
      .returning()
      .get();

    return c.json(hydrateRecurringItems(db, [inserted])[0], 201);
  });

  app.patch('/:id', async (c) => {
    const id = c.req.param('id');
    const existing = db.select().from(recurringItems).where(eq(recurringItems.id, id)).get();
    if (!existing) return c.json({ error: 'Recurring item not found' }, 404);

    const parsed = await parseJsonBody(c, updateRecurringSchema);
    if (!parsed.ok) return parsed.response;

    if (!hasPatchValues(parsed.data)) {
      return c.json(hydrateRecurringItems(db, [existing])[0]);
    }

    if (parsed.data.accountId !== undefined) {
      const account = db
        .select({ id: accounts.id })
        .from(accounts)
        .where(eq(accounts.id, parsed.data.accountId))
        .get();
      if (!account) return c.json({ error: 'Account not found' }, 404);
    }

    if (parsed.data.categoryId !== undefined) {
      const category = db
        .select({ id: categories.id })
        .from(categories)
        .where(eq(categories.id, parsed.data.categoryId))
        .get();
      if (!category) return c.json({ error: 'Category not found' }, 404);
    }

    const updated = db
      .update(recurringItems)
      .set(parsed.data)
      .where(eq(recurringItems.id, id))
      .returning()
      .get();

    return c.json(hydrateRecurringItems(db, [updated])[0]);
  });

  app.delete('/:id', (c) => {
    const id = c.req.param('id');
    const existing = db.select().from(recurringItems).where(eq(recurringItems.id, id)).get();
    if (!existing) return c.json({ error: 'Recurring item not found' }, 404);

    db.delete(recurringItems).where(eq(recurringItems.id, id)).run();
    return c.json({ deleted: true, id });
  });

  app.post('/:id/log', async (c) => {
    const id = c.req.param('id');
    const existing = db.select().from(recurringItems).where(eq(recurringItems.id, id)).get();
    if (!existing) return c.json({ error: 'Recurring item not found' }, 404);

    let body: unknown = {};
    try {
      body = await c.req.json();
    } catch {
      body = {};
    }
    const parsed = logRecurringSchema.safeParse(body);
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

    const txDate = parsed.data.date ?? existing.nextDueDate;
    const txAmount = parsed.data.amountCents ?? existing.amountCents;
    const txNotes = parsed.data.notes ?? null;
    const nextDue = advanceDueDate(existing.nextDueDate, existing.cadence);
    const now = new Date().toISOString();
    const txId = crypto.randomUUID();

    db.transaction((tx) => {
      tx.insert(transactions)
        .values({
          id: txId,
          accountId: existing.accountId,
          date: txDate,
          payee: existing.name,
          notes: txNotes,
          amountCents: txAmount,
          categoryId: existing.categoryId,
          isTransfer: false,
          transferPeerId: null,
          recurringItemId: existing.id,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      tx.update(recurringItems)
        .set({ nextDueDate: nextDue })
        .where(eq(recurringItems.id, existing.id))
        .run();
    });

    const createdTx = db.select().from(transactions).where(eq(transactions.id, txId)).get()!;
    const updatedRecurring = db
      .select()
      .from(recurringItems)
      .where(eq(recurringItems.id, existing.id))
      .get()!;

    return c.json(
      {
        transaction: hydrateTransactions(db, [createdTx])[0],
        recurringItem: hydrateRecurringItems(db, [updatedRecurring])[0],
      },
      201,
    );
  });

  return app;
}
