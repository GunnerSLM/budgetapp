import { Hono } from 'hono';
import { createAccountSchema, updateAccountSchema } from '@budgetapp/shared';
import { parseJsonBody } from '../lib/http.js';
import type { AppEnv } from '../middleware/auth.js';
import { createAccount, deleteAccount, updateAccount } from '../services/ledgerService.js';

export function createAccountsRoutes() {
  const app = new Hono<AppEnv>();

  app.get('/', (c) => {
    const includeArchived = c.req.query('includeArchived') === 'true';
    return c.json(c.get('workspace').listAccountsWithBalances(includeArchived));
  });

  app.post('/', async (c) => {
    const parsed = await parseJsonBody(c, createAccountSchema);
    if (!parsed.ok) return parsed.response;

    return c.json(createAccount(c.get('workspace'), parsed.data), 201);
  });

  app.patch('/:id', async (c) => {
    const parsed = await parseJsonBody(c, updateAccountSchema);
    if (!parsed.ok) return parsed.response;

    return c.json(updateAccount(c.get('workspace'), c.req.param('id'), parsed.data));
  });

  app.delete('/:id', (c) => {
    return c.json(deleteAccount(c.get('workspace'), c.req.param('id')));
  });

  return app;
}
