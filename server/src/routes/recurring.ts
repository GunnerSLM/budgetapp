import { Hono } from 'hono';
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
  updateRecurringItem,
} from '../services/recurringService.js';

export function createRecurringRoutes() {
  const app = new Hono<AppEnv>();

  app.get('/', (c) => {
    return c.json(listRecurringItems(c.get('workspace')));
  });

  app.post('/', async (c) => {
    const parsed = await parseJsonBody(c, createRecurringSchema);
    if (!parsed.ok) return parsed.response;

    return c.json(createRecurringItem(c.get('workspace'), parsed.data), 201);
  });

  app.patch('/:id', async (c) => {
    const parsed = await parseJsonBody(c, updateRecurringSchema);
    if (!parsed.ok) return parsed.response;

    return c.json(updateRecurringItem(c.get('workspace'), c.req.param('id'), parsed.data));
  });

  app.delete('/:id', (c) => {
    return c.json(deleteRecurringItem(c.get('workspace'), c.req.param('id')));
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

    return c.json(logOccurrence(ws, id, parsed.data), 201);
  });

  return app;
}
