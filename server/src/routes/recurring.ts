import crypto from 'node:crypto';
import { Hono } from 'hono';
import { asc } from 'drizzle-orm';
import {
  createRecurringSchema,
  logRecurringSchema,
  updateRecurringSchema,
} from '@budgetapp/shared';
import { accounts, categories, recurringItems, transactions } from '../db/schema.js';
import { hasPatchValues, parseJsonBody } from '../lib/http.js';
import type { AppEnv } from '../middleware/auth.js';
import { advanceDueDate, hydrateRecurringItems } from '../services/recurringService.js';
import { hydrateTransactions } from './transactions.js';

export function createRecurringRoutes() {
  const app = new Hono<AppEnv>();

  app.get('/', (c) => {
    const ws = c.get('workspace');
    const rows = ws.findAll(recurringItems, {
      orderBy: [asc(recurringItems.nextDueDate), asc(recurringItems.name)],
    });
    return c.json(hydrateRecurringItems(ws, rows));
  });

  app.post('/', async (c) => {
    const ws = c.get('workspace');
    const parsed = await parseJsonBody(c, createRecurringSchema);
    if (!parsed.ok) return parsed.response;

    if (!ws.findById(accounts, parsed.data.accountId)) {
      return c.json({ error: 'Account not found' }, 404);
    }

    if (!ws.findById(categories, parsed.data.categoryId)) {
      return c.json({ error: 'Category not found' }, 404);
    }

    const inserted = ws.insert(recurringItems, {
      id: crypto.randomUUID(),
      name: parsed.data.name,
      payeePattern: parsed.data.payeePattern,
      accountId: parsed.data.accountId,
      categoryId: parsed.data.categoryId,
      amountCents: parsed.data.amountCents,
      cadence: parsed.data.cadence,
      nextDueDate: parsed.data.nextDueDate,
      isActive: parsed.data.isActive,
    });

    return c.json(hydrateRecurringItems(ws, [inserted])[0], 201);
  });

  app.patch('/:id', async (c) => {
    const ws = c.get('workspace');
    const id = c.req.param('id');
    const existing = ws.findById(recurringItems, id);
    if (!existing) return c.json({ error: 'Recurring item not found' }, 404);

    const parsed = await parseJsonBody(c, updateRecurringSchema);
    if (!parsed.ok) return parsed.response;

    if (!hasPatchValues(parsed.data)) {
      return c.json(hydrateRecurringItems(ws, [existing])[0]);
    }

    if (parsed.data.accountId !== undefined && !ws.findById(accounts, parsed.data.accountId)) {
      return c.json({ error: 'Account not found' }, 404);
    }

    if (parsed.data.categoryId !== undefined && !ws.findById(categories, parsed.data.categoryId)) {
      return c.json({ error: 'Category not found' }, 404);
    }

    const updated = ws.updateById(recurringItems, id, parsed.data)!;
    return c.json(hydrateRecurringItems(ws, [updated])[0]);
  });

  app.delete('/:id', (c) => {
    const ws = c.get('workspace');
    const id = c.req.param('id');
    const existing = ws.findById(recurringItems, id);
    if (!existing) return c.json({ error: 'Recurring item not found' }, 404);

    ws.deleteById(recurringItems, id);
    return c.json({ deleted: true, id });
  });

  app.post('/:id/log', async (c) => {
    const ws = c.get('workspace');
    const id = c.req.param('id');
    const existing = ws.findById(recurringItems, id);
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

    ws.transaction((tx) => {
      tx.insert(transactions, {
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
      });

      tx.updateById(recurringItems, existing.id, { nextDueDate: nextDue });
    });

    const createdTx = ws.findById(transactions, txId)!;
    const updatedRecurring = ws.findById(recurringItems, existing.id)!;

    return c.json(
      {
        transaction: hydrateTransactions(ws, [createdTx])[0],
        recurringItem: hydrateRecurringItems(ws, [updatedRecurring])[0],
      },
      201,
    );
  });

  return app;
}
