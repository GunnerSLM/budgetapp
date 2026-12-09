import crypto from 'node:crypto';
import { Hono } from 'hono';
import { and, eq } from 'drizzle-orm';
import { setMonthlyBudgetSchema, yearMonthSchema } from '@budgetapp/shared';
import type { AppDatabase } from '../db/index.js';
import { categories, monthlyBudgets } from '../db/schema.js';
import { parseJsonBody } from '../lib/http.js';
import { computeMonthlyBudget } from '../services/budgetService.js';

export function createBudgetsRoutes(db: AppDatabase) {
  const app = new Hono();

  app.get('/:month', (c) => {
    const month = c.req.param('month');
    if (!yearMonthSchema.safeParse(month).success) {
      return c.json({ error: 'Invalid month format. Expected YYYY-MM.' }, 400);
    }

    return c.json(computeMonthlyBudget(db, month));
  });

  app.put('/:month/categories/:categoryId', async (c) => {
    const month = c.req.param('month');
    const categoryId = c.req.param('categoryId');

    if (!yearMonthSchema.safeParse(month).success) {
      return c.json({ error: 'Invalid month format. Expected YYYY-MM.' }, 400);
    }

    const cat = db.select().from(categories).where(eq(categories.id, categoryId)).get();
    if (!cat) {
      return c.json({ error: 'Category not found' }, 404);
    }

    const parsed = await parseJsonBody(c, setMonthlyBudgetSchema);
    if (!parsed.ok) return parsed.response;

    const { limitCents, applyToDefault } = parsed.data;

    db.transaction((tx) => {
      if (applyToDefault) {
        tx.update(categories)
          .set({ defaultMonthlyLimitCents: limitCents })
          .where(eq(categories.id, categoryId))
          .run();
        // Remove month-specific override if it matches default
        tx.delete(monthlyBudgets)
          .where(and(eq(monthlyBudgets.categoryId, categoryId), eq(monthlyBudgets.month, month)))
          .run();
      } else {
        const existing = tx
          .select()
          .from(monthlyBudgets)
          .where(and(eq(monthlyBudgets.categoryId, categoryId), eq(monthlyBudgets.month, month)))
          .get();

        if (existing) {
          tx.update(monthlyBudgets)
            .set({ limitCents })
            .where(eq(monthlyBudgets.id, existing.id))
            .run();
        } else {
          tx.insert(monthlyBudgets)
            .values({
              id: crypto.randomUUID(),
              categoryId,
              month,
              limitCents,
            })
            .run();
        }
      }
    });

    return c.json(computeMonthlyBudget(db, month));
  });

  app.delete('/:month/categories/:categoryId', (c) => {
    const month = c.req.param('month');
    const categoryId = c.req.param('categoryId');

    if (!yearMonthSchema.safeParse(month).success) {
      return c.json({ error: 'Invalid month format. Expected YYYY-MM.' }, 400);
    }

    db.delete(monthlyBudgets)
      .where(and(eq(monthlyBudgets.categoryId, categoryId), eq(monthlyBudgets.month, month)))
      .run();

    return c.json(computeMonthlyBudget(db, month));
  });

  return app;
}
