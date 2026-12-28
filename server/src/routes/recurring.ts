import { Hono, type Context } from 'hono';
import {
  createRecurringSchema,
  logRecurringSchema,
  updateRecurringSchema,
} from '@budgetapp/shared';
import { parseJsonBody } from '../lib/http.js';
import type { AppEnv } from '../middleware/auth.js';
import {
  createRecurringItem,
  deleteRecurringItem,
  listRecurringItems,
  logOccurrence,
  RecurringError,
  recurringErrorStatus,
  updateRecurringItem,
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
    return c.json(listRecurringItems(c.get('workspace')));
  });

  app.post('/', async (c) => {
    const parsed = await parseJsonBody(c, createRecurringSchema);
    if (!parsed.ok) return parsed.response;

    try {
      return c.json(createRecurringItem(c.get('workspace'), parsed.data), 201);
    } catch (err) {
      return handleRecurringError(c, err);
    }
  });

  app.patch('/:id', async (c) => {
    const parsed = await parseJsonBody(c, updateRecurringSchema);
    if (!parsed.ok) return parsed.response;

    try {
      return c.json(updateRecurringItem(c.get('workspace'), c.req.param('id'), parsed.data));
    } catch (err) {
      return handleRecurringError(c, err);
    }
  });

  app.delete('/:id', (c) => {
    try {
      return c.json(deleteRecurringItem(c.get('workspace'), c.req.param('id')));
    } catch (err) {
      return handleRecurringError(c, err);
    }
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
