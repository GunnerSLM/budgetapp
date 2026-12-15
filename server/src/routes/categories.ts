import crypto from 'node:crypto';
import { Hono } from 'hono';
import { asc, eq } from 'drizzle-orm';
import {
  createCategoryGroupSchema,
  updateCategoryGroupSchema,
  createCategorySchema,
  updateCategorySchema,
  currentYearMonth,
  type CategoryGroupWithCategories,
} from '@budgetapp/shared';
import { categoryGroups, categories } from '../db/schema.js';
import { hasPatchValues, parseJsonBody } from '../lib/http.js';
import type { AppEnv } from '../middleware/auth.js';

export function createCategoriesRoutes() {
  const app = new Hono<AppEnv>();

  app.get('/categories', (c) => {
    const ws = c.get('workspace');
    const includeArchived = c.req.query('includeArchived') === 'true';

    const groups = ws.findAll(categoryGroups, {
      orderBy: [asc(categoryGroups.sortOrder), asc(categoryGroups.name)],
    });

    const cats = ws
      .findAll(categories, {
        orderBy: [asc(categories.sortOrder), asc(categories.name)],
      })
      .filter((cat) => includeArchived || !cat.isArchived);

    const byGroup = new Map<string, typeof cats>();
    for (const cat of cats) {
      const list = byGroup.get(cat.groupId) ?? [];
      list.push(cat);
      byGroup.set(cat.groupId, list);
    }

    const result: CategoryGroupWithCategories[] = groups.map((g) => ({
      ...g,
      categories: byGroup.get(g.id) ?? [],
    }));

    return c.json(result);
  });

  app.post('/category-groups', async (c) => {
    const ws = c.get('workspace');
    const parsed = await parseJsonBody(c, createCategoryGroupSchema);
    if (!parsed.ok) return parsed.response;

    const inserted = ws.insert(categoryGroups, {
      id: crypto.randomUUID(),
      name: parsed.data.name,
      kind: parsed.data.kind,
      sortOrder: parsed.data.sortOrder ?? 0,
    });

    return c.json({ ...inserted, categories: [] }, 201);
  });

  app.patch('/category-groups/:id', async (c) => {
    const ws = c.get('workspace');
    const id = c.req.param('id');
    const existing = ws.findById(categoryGroups, id);
    if (!existing) return c.json({ error: 'Category group not found' }, 404);

    const parsed = await parseJsonBody(c, updateCategoryGroupSchema);
    if (!parsed.ok) return parsed.response;

    if (!hasPatchValues(parsed.data)) {
      return c.json(existing);
    }

    const updated = ws.updateById(categoryGroups, id, parsed.data);
    return c.json(updated);
  });

  app.delete('/category-groups/:id', (c) => {
    const ws = c.get('workspace');
    const id = c.req.param('id');
    const existing = ws.findById(categoryGroups, id);
    if (!existing) return c.json({ error: 'Category group not found' }, 404);

    const groupCatIds = ws
      .findAll(categories, { where: eq(categories.groupId, id) })
      .map((cat) => cat.id);

    if (ws.hasSplitReferencingCategories(groupCatIds)) {
      return c.json(
        {
          error:
            'Cannot delete category group because one or more of its categories are used by split transactions. Archive them or reassign those splits first.',
        },
        409,
      );
    }

    ws.deleteById(categoryGroups, id);
    return c.json({ deleted: true, id });
  });

  app.post('/categories', async (c) => {
    const ws = c.get('workspace');
    const parsed = await parseJsonBody(c, createCategorySchema);
    if (!parsed.ok) return parsed.response;

    const group = ws.findById(categoryGroups, parsed.data.groupId);
    if (!group) return c.json({ error: 'Category group not found' }, 404);

    const rolloverStartMonth = parsed.data.rolloverEnabled
      ? (parsed.data.rolloverStartMonth ?? currentYearMonth())
      : (parsed.data.rolloverStartMonth ?? null);

    const inserted = ws.insert(categories, {
      id: crypto.randomUUID(),
      groupId: parsed.data.groupId,
      name: parsed.data.name,
      icon: parsed.data.icon ?? null,
      color: parsed.data.color ?? null,
      defaultMonthlyLimitCents: parsed.data.defaultMonthlyLimitCents,
      rolloverEnabled: parsed.data.rolloverEnabled,
      rolloverStartMonth,
      isArchived: false,
      sortOrder: parsed.data.sortOrder ?? 0,
    });

    return c.json(inserted, 201);
  });

  app.patch('/categories/:id', async (c) => {
    const ws = c.get('workspace');
    const id = c.req.param('id');
    const existing = ws.findById(categories, id);
    if (!existing) return c.json({ error: 'Category not found' }, 404);

    const parsed = await parseJsonBody(c, updateCategorySchema);
    if (!parsed.ok) return parsed.response;

    if (!hasPatchValues(parsed.data)) {
      return c.json(existing);
    }

    if (parsed.data.groupId !== undefined && !ws.findById(categoryGroups, parsed.data.groupId)) {
      return c.json({ error: 'Category group not found' }, 404);
    }

    const patchValues = { ...parsed.data };
    const effectiveRolloverEnabled = patchValues.rolloverEnabled ?? existing.rolloverEnabled;
    if (
      effectiveRolloverEnabled &&
      patchValues.rolloverStartMonth === undefined &&
      !existing.rolloverStartMonth
    ) {
      patchValues.rolloverStartMonth = currentYearMonth();
    }

    const updated = ws.updateById(categories, id, patchValues);
    return c.json(updated);
  });

  app.delete('/categories/:id', (c) => {
    const ws = c.get('workspace');
    const id = c.req.param('id');
    const existing = ws.findById(categories, id);
    if (!existing) return c.json({ error: 'Category not found' }, 404);

    if (ws.hasSplitReferencingCategories([id])) {
      return c.json(
        {
          error:
            'Cannot delete category because it is used by split transactions. Archive it or reassign those splits first.',
        },
        409,
      );
    }

    ws.deleteById(categories, id);
    return c.json({ deleted: true, id });
  });

  return app;
}
