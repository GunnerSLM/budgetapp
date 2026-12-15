import crypto from 'node:crypto';
import { Hono } from 'hono';
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import { createAccountSchema, updateAccountSchema } from '@budgetapp/shared';
import { accounts, transactions } from '../db/schema.js';
import { hasPatchValues, parseJsonBody } from '../lib/http.js';
import type { AppEnv } from '../middleware/auth.js';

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
    const ws = c.get('workspace');
    const id = c.req.param('id');
    const existing = ws.findById(accounts, id);
    if (!existing) {
      return c.json({ error: 'Account not found' }, 404);
    }

    ws.transaction((tx) => {
      // Convert surviving transfer peers in other accounts to normal transactions
      // so they are not left orphaned with isTransfer=true and transferPeerId=null.
      const transferPeers = tx
        .findAll(transactions, {
          where: and(
            eq(transactions.accountId, id),
            eq(transactions.isTransfer, true),
            isNotNull(transactions.transferPeerId),
          ),
        })
        .map((r) => r.transferPeerId)
        .filter((peerId): peerId is string => Boolean(peerId));

      if (transferPeers.length > 0) {
        tx.updateWhere(transactions, inArray(transactions.id, transferPeers), {
          isTransfer: false,
          transferPeerId: null,
        });
      }

      tx.deleteById(accounts, id);
    });

    return c.json({ deleted: true, id });
  });

  return app;
}
