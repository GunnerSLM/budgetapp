import crypto from 'node:crypto';
import { Hono } from 'hono';
import { asc } from 'drizzle-orm';
import {
  createRuleSchema,
  updateRuleSchema,
  validateSafeRegex,
  type CategorizationRuleDetail,
} from '@budgetapp/shared';
import { categories, categorizationRules } from '../db/schema.js';
import { hasPatchValues, parseJsonBody } from '../lib/http.js';
import type { AppEnv } from '../middleware/auth.js';
import type { MemberWorkspace } from '../services/memberWorkspace.js';
import { applyRulesToUncategorizedTransactions } from '../services/ruleEngine.js';

function hydrateRules(
  workspace: MemberWorkspace,
  rows: (typeof categorizationRules.$inferSelect)[],
): CategorizationRuleDetail[] {
  const catMap = workspace.getCategoryNameMap();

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

export function createRulesRoutes() {
  const app = new Hono<AppEnv>();

  app.get('/', (c) => {
    const ws = c.get('workspace');
    const rows = ws.findAll(categorizationRules, {
      orderBy: [asc(categorizationRules.priority), asc(categorizationRules.pattern)],
    });
    return c.json(hydrateRules(ws, rows));
  });

  app.post('/', async (c) => {
    const ws = c.get('workspace');
    const parsed = await parseJsonBody(c, createRuleSchema);
    if (!parsed.ok) return parsed.response;

    if (parsed.data.assignCategoryId && !ws.findById(categories, parsed.data.assignCategoryId)) {
      return c.json({ error: 'Assigned category not found' }, 404);
    }

    const inserted = ws.insert(categorizationRules, {
      id: crypto.randomUUID(),
      matchField: parsed.data.matchField,
      matchType: parsed.data.matchType,
      pattern: parsed.data.pattern,
      assignCategoryId: parsed.data.assignCategoryId ?? null,
      renamePayee: parsed.data.renamePayee || null,
      priority: parsed.data.priority,
      isActive: parsed.data.isActive,
    });

    return c.json(hydrateRules(ws, [inserted])[0], 201);
  });

  app.patch('/:id', async (c) => {
    const ws = c.get('workspace');
    const id = c.req.param('id');
    const existing = ws.findById(categorizationRules, id);
    if (!existing) return c.json({ error: 'Rule not found' }, 404);

    const parsed = await parseJsonBody(c, updateRuleSchema);
    if (!parsed.ok) return parsed.response;

    if (!hasPatchValues(parsed.data)) {
      return c.json(hydrateRules(ws, [existing])[0]);
    }

    if (parsed.data.assignCategoryId && !ws.findById(categories, parsed.data.assignCategoryId)) {
      return c.json({ error: 'Assigned category not found' }, 404);
    }

    const effectiveMatchType = parsed.data.matchType ?? existing.matchType;
    const effectivePattern = parsed.data.pattern ?? existing.pattern;
    if (effectiveMatchType === 'regex') {
      const check = validateSafeRegex(effectivePattern);
      if (!check.valid) {
        return c.json({ error: check.reason ?? 'Invalid regex pattern' }, 400);
      }
    }

    const updated = ws.updateById(categorizationRules, id, {
      ...parsed.data,
      renamePayee:
        parsed.data.renamePayee !== undefined
          ? parsed.data.renamePayee || null
          : existing.renamePayee,
    })!;

    return c.json(hydrateRules(ws, [updated])[0]);
  });

  app.delete('/:id', (c) => {
    const ws = c.get('workspace');
    const id = c.req.param('id');
    const existing = ws.findById(categorizationRules, id);
    if (!existing) return c.json({ error: 'Rule not found' }, 404);

    ws.deleteById(categorizationRules, id);
    return c.json({ deleted: true, id });
  });

  app.post('/apply', (c) => {
    return c.json(applyRulesToUncategorizedTransactions(c.get('workspace')));
  });

  return app;
}
