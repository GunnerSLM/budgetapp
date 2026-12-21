import { Hono, type Context } from 'hono';
import { createRuleSchema, updateRuleSchema } from '@budgetapp/shared';
import { parseJsonBody } from '../lib/http.js';
import type { AppEnv } from '../middleware/auth.js';
import {
  applyRulesToUncategorizedTransactions,
  createRule,
  deleteRule,
  listRules,
  RuleError,
  ruleErrorStatus,
  updateRule,
} from '../services/ruleEngine.js';

function handleRuleError(c: Context<AppEnv>, err: unknown): Response {
  if (err instanceof RuleError) {
    return c.json({ error: err.message }, ruleErrorStatus(err));
  }
  throw err;
}

export function createRulesRoutes() {
  const app = new Hono<AppEnv>();

  app.get('/', (c) => {
    return c.json(listRules(c.get('workspace')));
  });

  app.post('/', async (c) => {
    const parsed = await parseJsonBody(c, createRuleSchema);
    if (!parsed.ok) return parsed.response;

    try {
      const created = createRule(c.get('workspace'), parsed.data);
      return c.json(created, 201);
    } catch (err) {
      return handleRuleError(c, err);
    }
  });

  app.patch('/:id', async (c) => {
    const parsed = await parseJsonBody(c, updateRuleSchema);
    if (!parsed.ok) return parsed.response;

    try {
      const updated = updateRule(c.get('workspace'), c.req.param('id'), parsed.data);
      return c.json(updated);
    } catch (err) {
      return handleRuleError(c, err);
    }
  });

  app.delete('/:id', (c) => {
    try {
      return c.json(deleteRule(c.get('workspace'), c.req.param('id')));
    } catch (err) {
      return handleRuleError(c, err);
    }
  });

  app.post('/apply', (c) => {
    return c.json(applyRulesToUncategorizedTransactions(c.get('workspace')));
  });

  return app;
}
