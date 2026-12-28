import { Hono, type Context } from 'hono';
import { createAccountSchema, updateAccountSchema } from '@budgetapp/shared';
import { parseJsonBody } from '../lib/http.js';
import type { AppEnv } from '../middleware/auth.js';
import {
  createAccount,
  deleteAccount,
  LedgerError,
  ledgerErrorStatus,
  updateAccount,
} from '../services/ledgerService.js';

function handleLedgerError(c: Context<AppEnv>, err: unknown): Response {
  if (err instanceof LedgerError) {
    return c.json({ error: err.message }, ledgerErrorStatus(err));
  }
  throw err;
}

export function createAccountsRoutes() {
  const app = new Hono<AppEnv>();

  app.get('/', (c) => {
    const includeArchived = c.req.query('includeArchived') === 'true';
    return c.json(c.get('workspace').listAccountsWithBalances(includeArchived));
  });

  app.post('/', async (c) => {
    const parsed = await parseJsonBody(c, createAccountSchema);
    if (!parsed.ok) return parsed.response;

    try {
      return c.json(createAccount(c.get('workspace'), parsed.data), 201);
    } catch (err) {
      return handleLedgerError(c, err);
    }
  });

  app.patch('/:id', async (c) => {
    const parsed = await parseJsonBody(c, updateAccountSchema);
    if (!parsed.ok) return parsed.response;

    try {
      return c.json(updateAccount(c.get('workspace'), c.req.param('id'), parsed.data));
    } catch (err) {
      return handleLedgerError(c, err);
    }
  });

  app.delete('/:id', (c) => {
    try {
      return c.json(deleteAccount(c.get('workspace'), c.req.param('id')));
    } catch (err) {
      return handleLedgerError(c, err);
    }
  });

  return app;
}
