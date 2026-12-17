import { Hono, type Context } from 'hono';
import { setMonthlyBudgetSchema } from '@budgetapp/shared';
import { parseJsonBody } from '../lib/http.js';
import type { AppEnv } from '../middleware/auth.js';
import {
  BudgetError,
  budgetErrorStatus,
  clearMonthlyBudgetOverride,
  computeMonthlyBudget,
  setMonthlyBudgetOverride,
} from '../services/budgetService.js';

function handleBudgetError(c: Context<AppEnv>, err: unknown): Response {
  if (err instanceof BudgetError) {
    return c.json({ error: err.message }, budgetErrorStatus(err));
  }
  throw err;
}

export function createBudgetsRoutes() {
  const app = new Hono<AppEnv>();

  app.get('/:month', (c) => {
    try {
      return c.json(computeMonthlyBudget(c.get('workspace'), c.req.param('month')));
    } catch (err) {
      return handleBudgetError(c, err);
    }
  });

  app.put('/:month/categories/:categoryId', async (c) => {
    const parsed = await parseJsonBody(c, setMonthlyBudgetSchema);
    if (!parsed.ok) return parsed.response;

    try {
      const budget = setMonthlyBudgetOverride(
        c.get('workspace'),
        c.req.param('month'),
        c.req.param('categoryId'),
        parsed.data,
      );
      return c.json(budget);
    } catch (err) {
      return handleBudgetError(c, err);
    }
  });

  app.delete('/:month/categories/:categoryId', (c) => {
    try {
      const budget = clearMonthlyBudgetOverride(
        c.get('workspace'),
        c.req.param('month'),
        c.req.param('categoryId'),
      );
      return c.json(budget);
    } catch (err) {
      return handleBudgetError(c, err);
    }
  });

  return app;
}
