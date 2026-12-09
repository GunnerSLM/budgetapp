import { Hono } from 'hono';
import { eq } from 'drizzle-orm';
import { updateSettingsSchema } from '@budgetapp/shared';
import type { AppDatabase } from '../db/index.js';
import { settings } from '../db/schema.js';
import { hasPatchValues, parseJsonBody } from '../lib/http.js';

function getOrCreateSettings(db: AppDatabase) {
  const row = db.select().from(settings).where(eq(settings.id, 1)).get();
  if (row) return row;
  return db
    .insert(settings)
    .values({ id: 1, currencyCode: 'USD', locale: 'en-US', theme: 'system' })
    .returning()
    .get();
}

export function createSettingsRoutes(db: AppDatabase) {
  const app = new Hono();

  app.get('/', (c) => {
    return c.json(getOrCreateSettings(db));
  });

  app.patch('/', async (c) => {
    const parsed = await parseJsonBody(c, updateSettingsSchema);
    if (!parsed.ok) return parsed.response;

    const current = getOrCreateSettings(db);
    if (!hasPatchValues(parsed.data)) {
      return c.json(current);
    }

    const updated = db
      .update(settings)
      .set(parsed.data)
      .where(eq(settings.id, 1))
      .returning()
      .get();

    return c.json(updated);
  });

  return app;
}
