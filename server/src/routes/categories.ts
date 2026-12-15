import crypto from 'node:crypto';
import { Hono } from 'hono';
import { and, asc, eq, inArray } from 'drizzle-orm';
import {
  createCategoryGroupSchema,
  updateCategoryGroupSchema,
  createCategorySchema,
  updateCategorySchema,
  currentYearMonth,
  type CategoryGroupWithCategories,
} from '@budgetapp/shared';
import type { AppDatabase } from '../db/index.js';
import { categoryGroups, categories, transactionSplits } from '../db/schema.js';
import { hasPatchValues, parseJsonBody } from '../lib/http.js';
import type { AppEnv } from '../middleware/auth.js';

export function createCategoriesRoutes(db: AppDatabase) {
  const app = new Hono<AppEnv>();

  app.get('/categories', (c) => {
    const memberId = c.get('member').id;
    const includeArchived = c.req.query('includeArchived') === 'true';

    const groups = db
      .select()
      .from(categoryGroups)
      .where(eq(categoryGroups.memberId, memberId))
      .orderBy(asc(categoryGroups.sortOrder), asc(categoryGroups.name))
      .all();

    const cats = db
      .select()
      .from(categories)
      .where(eq(categories.memberId, memberId))
      .orderBy(asc(categories.sortOrder), asc(categories.name))
      .all()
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
    const memberId = c.get('member').id;
    const parsed = await parseJsonBody(c, createCategoryGroupSchema);
    if (!parsed.ok) return parsed.response;

    const id = crypto.randomUUID();
    const inserted = db
      .insert(categoryGroups)
      .values({
        id,
        memberId,
        name: parsed.data.name,
        kind: parsed.data.kind,
        sortOrder: parsed.data.sortOrder ?? 0,
      })
      .returning()
      .get();

    return c.json({ ...inserted, categories: [] }, 201);
  });

  app.patch('/category-groups/:id', async (c) => {
    const memberId = c.get('member').id;
    const id = c.req.param('id');
    const existing = db
      .select()
      .from(categoryGroups)
      .where(and(eq(categoryGroups.id, id), eq(categoryGroups.memberId, memberId)))
      .get();
    if (!existing) return c.json({ error: 'Category group not found' }, 404);

    const parsed = await parseJsonBody(c, updateCategoryGroupSchema);
    if (!parsed.ok) return parsed.response;

    if (!hasPatchValues(parsed.data)) {
      return c.json(existing);
    }

    const updated = db
      .update(categoryGroups)
      .set(parsed.data)
      .where(and(eq(categoryGroups.id, id), eq(categoryGroups.memberId, memberId)))
      .returning()
      .get();

    return c.json(updated);
  });

  app.delete('/category-groups/:id', (c) => {
    const memberId = c.get('member').id;
    const id = c.req.param('id');
    const existing = db
      .select()
      .from(categoryGroups)
      .where(and(eq(categoryGroups.id, id), eq(categoryGroups.memberId, memberId)))
      .get();
    if (!existing) return c.json({ error: 'Category group not found' }, 404);

    const groupCats = db
      .select({ id: categories.id })
      .from(categories)
      .where(and(eq(categories.groupId, id), eq(categories.memberId, memberId)))
      .all()
      .map((cat) => cat.id);

    if (groupCats.length > 0) {
      const referencingSplit = db
        .select({ id: transactionSplits.id })
        .from(transactionSplits)
        .where(inArray(transactionSplits.categoryId, groupCats))
        .limit(1)
        .get();

      if (referencingSplit) {
        return c.json(
          {
            error:
              'Cannot delete category group because one or more of its categories are used by split transactions. Archive them or reassign those splits first.',
          },
          409,
        );
      }
    }

    db.delete(categoryGroups)
      .where(and(eq(categoryGroups.id, id), eq(categoryGroups.memberId, memberId)))
      .run();
    return c.json({ deleted: true, id });
  });

  app.post('/categories', async (c) => {
    const memberId = c.get('member').id;
    const parsed = await parseJsonBody(c, createCategorySchema);
    if (!parsed.ok) return parsed.response;

    const group = db
      .select()
      .from(categoryGroups)
      .where(and(eq(categoryGroups.id, parsed.data.groupId), eq(categoryGroups.memberId, memberId)))
      .get();
    if (!group) return c.json({ error: 'Category group not found' }, 404);

    const rolloverStartMonth = parsed.data.rolloverEnabled
      ? (parsed.data.rolloverStartMonth ?? currentYearMonth())
      : (parsed.data.rolloverStartMonth ?? null);

    const id = crypto.randomUUID();
    const inserted = db
      .insert(categories)
      .values({
        id,
        memberId,
        groupId: parsed.data.groupId,
        name: parsed.data.name,
        icon: parsed.data.icon ?? null,
        color: parsed.data.color ?? null,
        defaultMonthlyLimitCents: parsed.data.defaultMonthlyLimitCents,
        rolloverEnabled: parsed.data.rolloverEnabled,
        rolloverStartMonth,
        isArchived: false,
        sortOrder: parsed.data.sortOrder ?? 0,
      })
      .returning()
      .get();

    return c.json(inserted, 201);
  });

  app.patch('/categories/:id', async (c) => {
    const memberId = c.get('member').id;
    const id = c.req.param('id');
    const existing = db
      .select()
      .from(categories)
      .where(and(eq(categories.id, id), eq(categories.memberId, memberId)))
      .get();
    if (!existing) return c.json({ error: 'Category not found' }, 404);

    const parsed = await parseJsonBody(c, updateCategorySchema);
    if (!parsed.ok) return parsed.response;

    if (!hasPatchValues(parsed.data)) {
      return c.json(existing);
    }

    if (parsed.data.groupId !== undefined) {
      const group = db
        .select({ id: categoryGroups.id })
        .from(categoryGroups)
        .where(
          and(eq(categoryGroups.id, parsed.data.groupId), eq(categoryGroups.memberId, memberId)),
        )
        .get();
      if (!group) return c.json({ error: 'Category group not found' }, 404);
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

    const updated = db
      .update(categories)
      .set(patchValues)
      .where(and(eq(categories.id, id), eq(categories.memberId, memberId)))
      .returning()
      .get();

    return c.json(updated);
  });

  app.delete('/categories/:id', (c) => {
    const memberId = c.get('member').id;
    const id = c.req.param('id');
    const existing = db
      .select()
      .from(categories)
      .where(and(eq(categories.id, id), eq(categories.memberId, memberId)))
      .get();
    if (!existing) return c.json({ error: 'Category not found' }, 404);

    const referencingSplit = db
      .select({ id: transactionSplits.id })
      .from(transactionSplits)
      .where(eq(transactionSplits.categoryId, id))
      .limit(1)
      .get();

    if (referencingSplit) {
      return c.json(
        {
          error:
            'Cannot delete category because it is used by split transactions. Archive it or reassign those splits first.',
        },
        409,
      );
    }

    db.delete(categories)
      .where(and(eq(categories.id, id), eq(categories.memberId, memberId)))
      .run();
    return c.json({ deleted: true, id });
  });

  return app;
}
