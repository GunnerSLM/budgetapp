import type { Context } from 'hono';
import type { AppEnv } from '../middleware/auth.js';
import { BudgetError, budgetErrorStatus } from '../services/budgetService.js';

export function handleBudgetError(c: Context<AppEnv>, err: unknown): Response {
  if (err instanceof BudgetError) {
    return c.json({ error: err.message }, budgetErrorStatus(err));
  }
  throw err;
}
