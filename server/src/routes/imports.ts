import crypto from 'node:crypto';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { asc } from 'drizzle-orm';
import {
  createImportProfileSchema,
  importCommitRequestSchema,
  importPreviewRequestSchema,
} from '@budgetapp/shared';
import { accounts, categories, importProfiles, recurringItems } from '../db/schema.js';
import { parseJsonBody } from '../lib/http.js';
import type { AppEnv } from '../middleware/auth.js';
import { commitImport, previewImport } from '../services/importService.js';

export function createImportsRoutes() {
  const app = new Hono<AppEnv>();

  app.get('/import-profiles', (c) => {
    const rows = c.get('workspace').findAll(importProfiles, {
      orderBy: [asc(importProfiles.name)],
    });
    return c.json(rows);
  });

  app.post('/import-profiles', async (c) => {
    const ws = c.get('workspace');
    const parsed = await parseJsonBody(c, createImportProfileSchema);
    if (!parsed.ok) return parsed.response;

    if (parsed.data.accountId && !ws.findById(accounts, parsed.data.accountId)) {
      return c.json({ error: 'Account not found' }, 404);
    }

    const inserted = ws.insert(importProfiles, {
      id: crypto.randomUUID(),
      name: parsed.data.name,
      accountId: parsed.data.accountId ?? null,
      dateColumn: parsed.data.dateColumn,
      dateFormat: parsed.data.dateFormat,
      payeeColumn: parsed.data.payeeColumn,
      amountColumn: parsed.data.amountColumn ?? null,
      inflowColumn: parsed.data.inflowColumn ?? null,
      outflowColumn: parsed.data.outflowColumn ?? null,
      invertSign: parsed.data.invertSign,
      skipRows: parsed.data.skipRows,
    });

    return c.json(inserted, 201);
  });

  app.delete('/import-profiles/:id', (c) => {
    const ws = c.get('workspace');
    const id = c.req.param('id');
    const existing = ws.findById(importProfiles, id);
    if (!existing) return c.json({ error: 'Import profile not found' }, 404);

    ws.deleteById(importProfiles, id);
    return c.json({ deleted: true, id });
  });

  const importBodyLimit = bodyLimit({
    maxSize: 10 * 1024 * 1024, // 10 MB
    onError: (c) => c.json({ error: 'Import payload exceeds the 10 MB limit' }, 413),
  });

  app.post('/imports/preview', importBodyLimit, async (c) => {
    const ws = c.get('workspace');
    const parsed = await parseJsonBody(c, importPreviewRequestSchema);
    if (!parsed.ok) return parsed.response;

    if (!ws.findById(accounts, parsed.data.accountId)) {
      return c.json({ error: 'Account not found' }, 404);
    }

    const preview = previewImport(ws, parsed.data);
    return c.json(preview);
  });

  app.post('/imports/commit', importBodyLimit, async (c) => {
    const ws = c.get('workspace');
    const parsed = await parseJsonBody(c, importCommitRequestSchema);
    if (!parsed.ok) return parsed.response;

    if (!ws.findById(accounts, parsed.data.accountId)) {
      return c.json({ error: 'Account not found' }, 404);
    }

    const catIds = parsed.data.rows
      .map((r) => r.categoryId)
      .filter((v): v is string => Boolean(v));
    if (!ws.allExist(categories, catIds)) {
      return c.json({ error: 'One or more referenced categories were not found' }, 400);
    }

    const recIds = parsed.data.rows
      .map((r) => r.recurringItemId)
      .filter((v): v is string => Boolean(v));
    if (!ws.allExist(recurringItems, recIds)) {
      return c.json({ error: 'One or more referenced recurring items were not found' }, 400);
    }

    const result = commitImport(ws, parsed.data);
    return c.json(result, 201);
  });

  return app;
}
