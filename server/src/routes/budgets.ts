import crypto from 'node:crypto';
import { Hono } from 'hono';
import { and, eq } from 'drizzle-orm';
import { setMonthlyBudgetSchema, yearMonthSchema } from '@budgetapp/shared';
import { categories, monthlyBudgets } from '../db/schema.js';
import { parseJsonBody } from '../lib/http.js';
import type { AppEnv } from '../middleware/auth.js';
import { computeMonthlyBudget } from '../services/budgetService.js';

export function createBudgetsRoutes() {
  const app = new Hono<AppEnv>();

  app.get('/:month', (c) => {
    const ws = c.get('workspace');
    const month = c.req.param('month');
    if (!yearMonthSchema.safeParse(month).success) {
      return c.json({ error: 'Invalid month format. Expected YYYY-MM.' }, 400);
    }

    return c.json(computeMonthlyBudget(ws, month));
  });

  app.put('/:month/categories/:categoryId', async (c) => {
    const ws = c.get('workspace');
    const month = c.req.param('month');
    const categoryId = c.req.param('categoryId');

    if (!yearMonthSchema.safeParse(month).success) {
      return c.json({ error: 'Invalid month format. Expected YYYY-MM.' }, 400);
    }

    const cat = ws.findById(categories, categoryId);
    if (!cat) {
      return c.json({ error: 'Category not found' }, 404);
    }

    const parsed = await parseJsonBody(c, setMonthlyBudgetSchema);
    if (!parsed.ok) return parsed.response;

    const { limitCents, applyToDefault } = parsed.data;

    ws.transaction((tx) => {
      if (applyToDefault) {
        tx.updateById(categories, categoryId, { defaultMonthlyLimitCents: limitCents });
        // Remove month-specific override if it matches default
        tx.deleteWhere(
          monthlyBudgets,
          and(eq(monthlyBudgets.categoryId, categoryId), eq(monthlyBudgets.month, month))!,
        );
      } else {
        const existing = tx.findFirst(
          monthlyBudgets,
          and(eq(monthlyBudgets.categoryId, categoryId), eq(monthlyBudgets.month, month)),
        );

        if (existing) {
          tx.updateById(monthlyBudgets, existing.id, { limitCents });
        } else {
          tx.insert(monthlyBudgets, {
            id: crypto.randomUUID(),
            categoryId,
            month,
            limitCents,
          });
        }
      }
    });

    return c.json(computeMonthlyBudget(ws, month));
  });

  app.delete('/:month/categories/:categoryId', (c) => {
    const ws = c.get('workspace');
    const month = c.req.param('month');
    const categoryId = c.req.param('categoryId');

    if (!yearMonthSchema.safeParse(month).success) {
      return c.json({ error: 'Invalid month format. Expected YYYY-MM.' }, 400);
    }

    const cat = ws.findById(categories, categoryId);
    if (!cat) {
      return c.json({ error: 'Category not found' }, 404);
    }

    ws.deleteWhere(
      monthlyBudgets,
      and(eq(monthlyBudgets.categoryId, categoryId), eq(monthlyBudgets.month, month))!,
    );

    return c.json(computeMonthlyBudget(ws, month));
  });

  return app;
}
