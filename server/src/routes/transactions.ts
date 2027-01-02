import { Hono } from 'hono';
import {
  bulkTransactionsSchema,
  createTransactionSchema,
  updateTransactionSchema,
} from '@budgetapp/shared';
import { parseJsonBody } from '../lib/http.js';
import type { AppEnv } from '../middleware/auth.js';
import {
  bulkMutateTransactions,
  createTransaction,
  deleteTransaction,
  getTransaction,
  listTransactions,
  updateTransaction,
} from '../services/ledgerService.js';

export function createTransactionsRoutes() {
  const app = new Hono<AppEnv>();

  app.get('/', (c) => {
    const ws = c.get('workspace');
    const limitParam = c.req.query('limit');
    const offsetParam = c.req.query('offset');

    const result = listTransactions(ws, {
      month: c.req.query('month'),
      startDate: c.req.query('startDate'),
      endDate: c.req.query('endDate'),
      accountId: c.req.query('accountId'),
      categoryId: c.req.query('categoryId'),
      search: c.req.query('search'),
      uncategorizedOnly: c.req.query('uncategorizedOnly') === 'true',
      transfersOnly: c.req.query('transfersOnly') === 'true',
      limit: limitParam !== undefined ? Number(limitParam) : undefined,
      offset: offsetParam !== undefined ? Number(offsetParam) : undefined,
    });

    return c.json(result);
  });

  app.post('/bulk', async (c) => {
    const parsed = await parseJsonBody(c, bulkTransactionsSchema);
    if (!parsed.ok) return parsed.response;

    const result = bulkMutateTransactions(c.get('workspace'), parsed.data);
    return c.json(result);
  });

  app.get('/:id', (c) => {
    return c.json(getTransaction(c.get('workspace'), c.req.param('id')));
  });

  app.post('/', async (c) => {
    const parsed = await parseJsonBody(c, createTransactionSchema);
    if (!parsed.ok) return parsed.response;

    const created = createTransaction(c.get('workspace'), parsed.data);
    return c.json(created, 201);
  });

  app.patch('/:id', async (c) => {
    const parsed = await parseJsonBody(c, updateTransactionSchema);
    if (!parsed.ok) return parsed.response;

    const updated = updateTransaction(c.get('workspace'), c.req.param('id'), parsed.data);
    return c.json(updated);
  });

  app.delete('/:id', (c) => {
    return c.json(deleteTransaction(c.get('workspace'), c.req.param('id')));
  });

  return app;
}
