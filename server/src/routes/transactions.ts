import { Hono, type Context } from 'hono';
import { createTransactionSchema, updateTransactionSchema } from '@budgetapp/shared';
import { parseJsonBody } from '../lib/http.js';
import type { AppEnv } from '../middleware/auth.js';
import {
  createTransaction,
  deleteTransaction,
  getTransaction,
  LedgerError,
  ledgerErrorStatus,
  listTransactions,
  updateTransaction,
} from '../services/ledgerService.js';

function handleLedgerError(c: Context<AppEnv>, err: unknown): Response {
  if (err instanceof LedgerError) {
    return c.json({ error: err.message }, ledgerErrorStatus(err));
  }
  throw err;
}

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

  app.get('/:id', (c) => {
    try {
      return c.json(getTransaction(c.get('workspace'), c.req.param('id')));
    } catch (err) {
      return handleLedgerError(c, err);
    }
  });

  app.post('/', async (c) => {
    const parsed = await parseJsonBody(c, createTransactionSchema);
    if (!parsed.ok) return parsed.response;

    try {
      const created = createTransaction(c.get('workspace'), parsed.data);
      return c.json(created, 201);
    } catch (err) {
      return handleLedgerError(c, err);
    }
  });

  app.patch('/:id', async (c) => {
    const parsed = await parseJsonBody(c, updateTransactionSchema);
    if (!parsed.ok) return parsed.response;

    try {
      const updated = updateTransaction(c.get('workspace'), c.req.param('id'), parsed.data);
      return c.json(updated);
    } catch (err) {
      return handleLedgerError(c, err);
    }
  });

  app.delete('/:id', (c) => {
    try {
      return c.json(deleteTransaction(c.get('workspace'), c.req.param('id')));
    } catch (err) {
      return handleLedgerError(c, err);
    }
  });

  return app;
}
