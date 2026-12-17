import { Hono, type Context } from 'hono';
import {
  createCategoryGroupSchema,
  createCategorySchema,
  updateCategoryGroupSchema,
  updateCategorySchema,
} from '@budgetapp/shared';
import { parseJsonBody } from '../lib/http.js';
import type { AppEnv } from '../middleware/auth.js';
import {
  BudgetError,
  budgetErrorStatus,
  createCategory,
  createCategoryGroup,
  deleteCategory,
  deleteCategoryGroup,
  listCategoryGroups,
  updateCategory,
  updateCategoryGroup,
} from '../services/budgetService.js';

function handleBudgetError(c: Context<AppEnv>, err: unknown): Response {
  if (err instanceof BudgetError) {
    return c.json({ error: err.message }, budgetErrorStatus(err));
  }
  throw err;
}

export function createCategoriesRoutes() {
  const app = new Hono<AppEnv>();

  app.get('/categories', (c) => {
    const includeArchived = c.req.query('includeArchived') === 'true';
    return c.json(listCategoryGroups(c.get('workspace'), { includeArchived }));
  });

  app.post('/category-groups', async (c) => {
    const parsed = await parseJsonBody(c, createCategoryGroupSchema);
    if (!parsed.ok) return parsed.response;

    try {
      const created = createCategoryGroup(c.get('workspace'), parsed.data);
      return c.json(created, 201);
    } catch (err) {
      return handleBudgetError(c, err);
    }
  });

  app.patch('/category-groups/:id', async (c) => {
    const parsed = await parseJsonBody(c, updateCategoryGroupSchema);
    if (!parsed.ok) return parsed.response;

    try {
      const updated = updateCategoryGroup(c.get('workspace'), c.req.param('id'), parsed.data);
      return c.json(updated);
    } catch (err) {
      return handleBudgetError(c, err);
    }
  });

  app.delete('/category-groups/:id', (c) => {
    try {
      return c.json(deleteCategoryGroup(c.get('workspace'), c.req.param('id')));
    } catch (err) {
      return handleBudgetError(c, err);
    }
  });

  app.post('/categories', async (c) => {
    const parsed = await parseJsonBody(c, createCategorySchema);
    if (!parsed.ok) return parsed.response;

    try {
      const created = createCategory(c.get('workspace'), parsed.data);
      return c.json(created, 201);
    } catch (err) {
      return handleBudgetError(c, err);
    }
  });

  app.patch('/categories/:id', async (c) => {
    const parsed = await parseJsonBody(c, updateCategorySchema);
    if (!parsed.ok) return parsed.response;

    try {
      const updated = updateCategory(c.get('workspace'), c.req.param('id'), parsed.data);
      return c.json(updated);
    } catch (err) {
      return handleBudgetError(c, err);
    }
  });

  app.delete('/categories/:id', (c) => {
    try {
      return c.json(deleteCategory(c.get('workspace'), c.req.param('id')));
    } catch (err) {
      return handleBudgetError(c, err);
    }
  });

  return app;
}
