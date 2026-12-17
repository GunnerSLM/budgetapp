import crypto from 'node:crypto';
import { Hono, type Context } from 'hono';
import { asc } from 'drizzle-orm';
import {
  createRecurringSchema,
  logRecurringSchema,
  updateRecurringSchema,
} from '@budgetapp/shared';
import { accounts, categories, recurringItems } from '../db/schema.js';
import { hasPatchValues, parseJsonBody } from '../lib/http.js';
import type { AppEnv } from '../middleware/auth.js';
import {
  hydrateRecurringItems,
  logOccurrence,
  RecurringError,
  recurringErrorStatus,
} from '../services/recurringService.js';

function handleRecurringError(c: Context<AppEnv>, err: unknown): Response {
  if (err instanceof RecurringError) {
    return c.json({ error: err.message }, recurringErrorStatus(err));
  }
  throw err;
}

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

    let body: unknown = {};
    try {
      body = await c.req.json();
    } catch {
      body = {};
    }
    const parsed = logRecurringSchema.safeParse(body);
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

    try {
      return c.json(logOccurrence(ws, id, parsed.data), 201);
    } catch (err) {
      return handleRecurringError(c, err);
    }
  });

  return app;
}
