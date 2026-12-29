import { Hono } from 'hono';
import { createRuleSchema, updateRuleSchema } from '@budgetapp/shared';
import { parseJsonBody } from '../lib/http.js';
import type { AppEnv } from '../middleware/auth.js';
import {
  applyRulesToUncategorizedTransactions,
  createRule,
  deleteRule,
  listRules,
  updateRule,
} from '../services/ruleEngine.js';

export function createRulesRoutes() {
  const app = new Hono<AppEnv>();

  app.get('/', (c) => {
    return c.json(listRules(c.get('workspace')));
  });

  app.post('/', async (c) => {
    const parsed = await parseJsonBody(c, createRuleSchema);
    if (!parsed.ok) return parsed.response;

    const created = createRule(c.get('workspace'), parsed.data);
    return c.json(created, 201);
  });

  app.patch('/:id', async (c) => {
    const parsed = await parseJsonBody(c, updateRuleSchema);
    if (!parsed.ok) return parsed.response;

    const updated = updateRule(c.get('workspace'), c.req.param('id'), parsed.data);
    return c.json(updated);
  });

  app.delete('/:id', (c) => {
    return c.json(deleteRule(c.get('workspace'), c.req.param('id')));
  });

  app.post('/apply', (c) => {
    return c.json(applyRulesToUncategorizedTransactions(c.get('workspace')));
  });

  return app;
}
