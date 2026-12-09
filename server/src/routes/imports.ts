import crypto from 'node:crypto';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { asc, eq, inArray } from 'drizzle-orm';
import {
  createImportProfileSchema,
  importCommitRequestSchema,
  importPreviewRequestSchema,
} from '@budgetapp/shared';
import type { AppDatabase } from '../db/index.js';
import { accounts, categories, importProfiles, recurringItems } from '../db/schema.js';
import { parseJsonBody } from '../lib/http.js';
import { commitImport, previewImport } from '../services/importService.js';

export function createImportsRoutes(db: AppDatabase) {
  const app = new Hono();

  app.get('/import-profiles', (c) => {
    const rows = db.select().from(importProfiles).orderBy(asc(importProfiles.name)).all();
    return c.json(rows);
  });

  app.post('/import-profiles', async (c) => {
    const parsed = await parseJsonBody(c, createImportProfileSchema);
    if (!parsed.ok) return parsed.response;

    if (parsed.data.accountId) {
      const account = db
        .select({ id: accounts.id })
        .from(accounts)
        .where(eq(accounts.id, parsed.data.accountId))
        .get();
      if (!account) return c.json({ error: 'Account not found' }, 404);
    }

    const id = crypto.randomUUID();
    const inserted = db
      .insert(importProfiles)
      .values({
        id,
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
      })
      .returning()
      .get();

    return c.json(inserted, 201);
  });

  app.delete('/import-profiles/:id', (c) => {
    const id = c.req.param('id');
    const existing = db.select().from(importProfiles).where(eq(importProfiles.id, id)).get();
    if (!existing) return c.json({ error: 'Import profile not found' }, 404);

    db.delete(importProfiles).where(eq(importProfiles.id, id)).run();
    return c.json({ deleted: true, id });
  });

  const importBodyLimit = bodyLimit({
    maxSize: 10 * 1024 * 1024, // 10 MB
    onError: (c) => c.json({ error: 'Import payload exceeds the 10 MB limit' }, 413),
  });

  app.post('/imports/preview', importBodyLimit, async (c) => {
    const parsed = await parseJsonBody(c, importPreviewRequestSchema);
    if (!parsed.ok) return parsed.response;

    const account = db
      .select()
      .from(accounts)
      .where(eq(accounts.id, parsed.data.accountId))
      .get();
    if (!account) return c.json({ error: 'Account not found' }, 404);

    const preview = previewImport(db, parsed.data);
    return c.json(preview);
  });

  app.post('/imports/commit', importBodyLimit, async (c) => {
    const parsed = await parseJsonBody(c, importCommitRequestSchema);
    if (!parsed.ok) return parsed.response;

    const account = db
      .select()
      .from(accounts)
      .where(eq(accounts.id, parsed.data.accountId))
      .get();
    if (!account) return c.json({ error: 'Account not found' }, 404);

    const catIds = Array.from(
      new Set(parsed.data.rows.map((r) => r.categoryId).filter((v): v is string => Boolean(v))),
    );
    if (catIds.length > 0) {
      const existingCats = db
        .select({ id: categories.id })
        .from(categories)
        .where(inArray(categories.id, catIds))
        .all();
      if (existingCats.length !== catIds.length) {
        return c.json({ error: 'One or more referenced categories were not found' }, 400);
      }
    }

    const recIds = Array.from(
      new Set(
        parsed.data.rows.map((r) => r.recurringItemId).filter((v): v is string => Boolean(v)),
      ),
    );
    if (recIds.length > 0) {
      const existingRecs = db
        .select({ id: recurringItems.id })
        .from(recurringItems)
        .where(inArray(recurringItems.id, recIds))
        .all();
      if (existingRecs.length !== recIds.length) {
        return c.json({ error: 'One or more referenced recurring items were not found' }, 400);
      }
    }

    const result = commitImport(db, parsed.data);
    return c.json(result, 201);
  });

  return app;
}
