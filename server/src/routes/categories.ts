import { Hono } from 'hono';
import {
  createCategoryGroupSchema,
  createCategorySchema,
  updateCategoryGroupSchema,
  updateCategorySchema,
} from '@budgetapp/shared';
import { parseJsonBody } from '../lib/http.js';
import type { AppEnv } from '../middleware/auth.js';
import {
  createCategory,
  createCategoryGroup,
  deleteCategory,
  deleteCategoryGroup,
  listCategoryGroups,
  updateCategory,
  updateCategoryGroup,
} from '../services/budgetService.js';

export function createCategoriesRoutes() {
  const app = new Hono<AppEnv>();

  app.get('/categories', (c) => {
    const includeArchived = c.req.query('includeArchived') === 'true';
    return c.json(listCategoryGroups(c.get('workspace'), { includeArchived }));
  });

  app.post('/category-groups', async (c) => {
    const parsed = await parseJsonBody(c, createCategoryGroupSchema);
    if (!parsed.ok) return parsed.response;

    const created = createCategoryGroup(c.get('workspace'), parsed.data);
    return c.json(created, 201);
  });

  app.patch('/category-groups/:id', async (c) => {
    const parsed = await parseJsonBody(c, updateCategoryGroupSchema);
    if (!parsed.ok) return parsed.response;

    const updated = updateCategoryGroup(c.get('workspace'), c.req.param('id'), parsed.data);
    return c.json(updated);
  });

  app.delete('/category-groups/:id', (c) => {
    return c.json(deleteCategoryGroup(c.get('workspace'), c.req.param('id')));
  });

  app.post('/categories', async (c) => {
    const parsed = await parseJsonBody(c, createCategorySchema);
    if (!parsed.ok) return parsed.response;

    const created = createCategory(c.get('workspace'), parsed.data);
    return c.json(created, 201);
  });

  app.patch('/categories/:id', async (c) => {
    const parsed = await parseJsonBody(c, updateCategorySchema);
    if (!parsed.ok) return parsed.response;

    const updated = updateCategory(c.get('workspace'), c.req.param('id'), parsed.data);
    return c.json(updated);
  });

  app.delete('/categories/:id', (c) => {
    return c.json(deleteCategory(c.get('workspace'), c.req.param('id')));
  });

  return app;
}
