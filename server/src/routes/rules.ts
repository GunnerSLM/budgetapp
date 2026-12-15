import crypto from 'node:crypto';
import { Hono } from 'hono';
import { and, asc, eq } from 'drizzle-orm';
import {
  createRuleSchema,
  updateRuleSchema,
  validateSafeRegex,
  type CategorizationRuleDetail,
} from '@budgetapp/shared';
import type { AppDatabase } from '../db/index.js';
import { categories, categorizationRules } from '../db/schema.js';
import { hasPatchValues, parseJsonBody } from '../lib/http.js';
import type { AppEnv } from '../middleware/auth.js';
import { applyRulesToUncategorizedTransactions } from '../services/ruleEngine.js';

function hydrateRules(
  db: AppDatabase,
  memberId: string,
  rows: (typeof categorizationRules.$inferSelect)[],
): CategorizationRuleDetail[] {
  const catMap = new Map(
    db
      .select({ id: categories.id, name: categories.name })
      .from(categories)
      .where(eq(categories.memberId, memberId))
      .all()
      .map((c) => [c.id, c.name]),
  );

  return rows.map((r) => ({
    id: r.id,
    matchField: r.matchField,
    matchType: r.matchType,
    pattern: r.pattern,
    assignCategoryId: r.assignCategoryId,
    assignCategoryName: r.assignCategoryId ? (catMap.get(r.assignCategoryId) ?? null) : null,
    renamePayee: r.renamePayee,
    priority: r.priority,
    isActive: r.isActive,
  }));
}

export function createRulesRoutes(db: AppDatabase) {
  const app = new Hono<AppEnv>();

  app.get('/', (c) => {
    const memberId = c.get('member').id;
    const rows = db
      .select()
      .from(categorizationRules)
      .where(eq(categorizationRules.memberId, memberId))
      .orderBy(asc(categorizationRules.priority), asc(categorizationRules.pattern))
      .all();
    return c.json(hydrateRules(db, memberId, rows));
  });

  app.post('/', async (c) => {
    const memberId = c.get('member').id;
    const parsed = await parseJsonBody(c, createRuleSchema);
    if (!parsed.ok) return parsed.response;

    if (parsed.data.assignCategoryId) {
      const cat = db
        .select({ id: categories.id })
        .from(categories)
        .where(
          and(eq(categories.id, parsed.data.assignCategoryId), eq(categories.memberId, memberId)),
        )
        .get();
      if (!cat) return c.json({ error: 'Assigned category not found' }, 404);
    }

    const id = crypto.randomUUID();
    const inserted = db
      .insert(categorizationRules)
      .values({
        id,
        memberId,
        matchField: parsed.data.matchField,
        matchType: parsed.data.matchType,
        pattern: parsed.data.pattern,
        assignCategoryId: parsed.data.assignCategoryId ?? null,
        renamePayee: parsed.data.renamePayee || null,
        priority: parsed.data.priority,
        isActive: parsed.data.isActive,
      })
      .returning()
      .get();

    return c.json(hydrateRules(db, memberId, [inserted])[0], 201);
  });

  app.patch('/:id', async (c) => {
    const memberId = c.get('member').id;
    const id = c.req.param('id');
    const existing = db
      .select()
      .from(categorizationRules)
      .where(and(eq(categorizationRules.id, id), eq(categorizationRules.memberId, memberId)))
      .get();
    if (!existing) return c.json({ error: 'Rule not found' }, 404);

    const parsed = await parseJsonBody(c, updateRuleSchema);
    if (!parsed.ok) return parsed.response;

    if (!hasPatchValues(parsed.data)) {
      return c.json(hydrateRules(db, memberId, [existing])[0]);
    }

    if (parsed.data.assignCategoryId) {
      const cat = db
        .select({ id: categories.id })
        .from(categories)
        .where(
          and(eq(categories.id, parsed.data.assignCategoryId), eq(categories.memberId, memberId)),
        )
        .get();
      if (!cat) return c.json({ error: 'Assigned category not found' }, 404);
    }

    const effectiveMatchType = parsed.data.matchType ?? existing.matchType;
    const effectivePattern = parsed.data.pattern ?? existing.pattern;
    if (effectiveMatchType === 'regex') {
      const check = validateSafeRegex(effectivePattern);
      if (!check.valid) {
        return c.json({ error: check.reason ?? 'Invalid regex pattern' }, 400);
      }
    }

    const updated = db
      .update(categorizationRules)
      .set({
        ...parsed.data,
        renamePayee:
          parsed.data.renamePayee !== undefined
            ? parsed.data.renamePayee || null
            : existing.renamePayee,
      })
      .where(and(eq(categorizationRules.id, id), eq(categorizationRules.memberId, memberId)))
      .returning()
      .get();

    return c.json(hydrateRules(db, memberId, [updated])[0]);
  });

  app.delete('/:id', (c) => {
    const memberId = c.get('member').id;
    const id = c.req.param('id');
    const existing = db
      .select()
      .from(categorizationRules)
      .where(and(eq(categorizationRules.id, id), eq(categorizationRules.memberId, memberId)))
      .get();
    if (!existing) return c.json({ error: 'Rule not found' }, 404);

    db.delete(categorizationRules)
      .where(and(eq(categorizationRules.id, id), eq(categorizationRules.memberId, memberId)))
      .run();
    return c.json({ deleted: true, id });
  });

  app.post('/apply', (c) => {
    const memberId = c.get('member').id;
    const result = applyRulesToUncategorizedTransactions(db, memberId);
    return c.json(result);
  });

  return app;
}
