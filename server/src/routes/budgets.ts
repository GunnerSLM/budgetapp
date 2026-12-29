import { Hono } from 'hono';
import { setMonthlyBudgetSchema } from '@budgetapp/shared';
import { parseJsonBody } from '../lib/http.js';
import type { AppEnv } from '../middleware/auth.js';
import {
  clearMonthlyBudgetOverride,
  computeMonthlyBudget,
  setMonthlyBudgetOverride,
} from '../services/budgetService.js';

export function createBudgetsRoutes() {
  const app = new Hono<AppEnv>();

  app.get('/:month', (c) => {
    return c.json(computeMonthlyBudget(c.get('workspace'), c.req.param('month')));
  });

  app.put('/:month/categories/:categoryId', async (c) => {
    const parsed = await parseJsonBody(c, setMonthlyBudgetSchema);
    if (!parsed.ok) return parsed.response;

    const budget = setMonthlyBudgetOverride(
      c.get('workspace'),
      c.req.param('month'),
      c.req.param('categoryId'),
      parsed.data,
    );
    return c.json(budget);
  });

  app.delete('/:month/categories/:categoryId', (c) => {
    const budget = clearMonthlyBudgetOverride(
      c.get('workspace'),
      c.req.param('month'),
      c.req.param('categoryId'),
    );
    return c.json(budget);
  });

  return app;
}
