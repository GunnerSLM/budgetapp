import crypto from 'node:crypto';
import { Hono } from 'hono';
import { createAccountSchema, updateAccountSchema } from '@budgetapp/shared';
import { accounts } from '../db/schema.js';
import { hasPatchValues, parseJsonBody } from '../lib/http.js';
import type { AppEnv } from '../middleware/auth.js';
import { deleteAccount, LedgerError, ledgerErrorStatus } from '../services/ledgerService.js';

export function createAccountsRoutes() {
  const app = new Hono<AppEnv>();

  app.get('/', (c) => {
    const includeArchived = c.req.query('includeArchived') === 'true';
    return c.json(c.get('workspace').listAccountsWithBalances(includeArchived));
  });

  app.post('/', async (c) => {
    const ws = c.get('workspace');
    const parsed = await parseJsonBody(c, createAccountSchema);
    if (!parsed.ok) return parsed.response;

    const id = crypto.randomUUID();
    const now = new Date().toISOString();

    ws.insert(accounts, {
      id,
      name: parsed.data.name,
      type: parsed.data.type,
      openingBalanceCents: parsed.data.openingBalanceCents,
      openingBalanceDate: parsed.data.openingBalanceDate,
      isArchived: false,
      createdAt: now,
    });

    const created = ws.getAccountWithBalance(id);
    return c.json(created, 201);
  });

  app.patch('/:id', async (c) => {
    const ws = c.get('workspace');
    const id = c.req.param('id');
    const existing = ws.findById(accounts, id);
    if (!existing) {
      return c.json({ error: 'Account not found' }, 404);
    }

    const parsed = await parseJsonBody(c, updateAccountSchema);
    if (!parsed.ok) return parsed.response;

    if (hasPatchValues(parsed.data)) {
      ws.updateById(accounts, id, parsed.data);
    }

    const updated = ws.getAccountWithBalance(id);
    return c.json(updated);
  });

  app.delete('/:id', (c) => {
    try {
      return c.json(deleteAccount(c.get('workspace'), c.req.param('id')));
    } catch (err) {
      if (err instanceof LedgerError) {
        return c.json({ error: err.message }, ledgerErrorStatus(err));
      }
      throw err;
    }
  });

  return app;
}
