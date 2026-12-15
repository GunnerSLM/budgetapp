import { Hono } from 'hono';
import { eq } from 'drizzle-orm';
import { updateSettingsSchema } from '@budgetapp/shared';
import type { AppDatabase } from '../db/index.js';
import { settings } from '../db/schema.js';
import { hasPatchValues, parseJsonBody } from '../lib/http.js';
import type { AppEnv } from '../middleware/auth.js';

function getOrCreateSettings(db: AppDatabase, memberId: string) {
  const row = db.select().from(settings).where(eq(settings.memberId, memberId)).get();
  if (row) return row;
  return db
    .insert(settings)
    .values({ memberId, currencyCode: 'USD', locale: 'en-US', theme: 'system' })
    .returning()
    .get();
}

export function createSettingsRoutes(db: AppDatabase) {
  const app = new Hono<AppEnv>();

  app.get('/', (c) => {
    const memberId = c.get('member').id;
    return c.json(getOrCreateSettings(db, memberId));
  });

  app.patch('/', async (c) => {
    const memberId = c.get('member').id;
    const parsed = await parseJsonBody(c, updateSettingsSchema);
    if (!parsed.ok) return parsed.response;

    const current = getOrCreateSettings(db, memberId);
    if (!hasPatchValues(parsed.data)) {
      return c.json(current);
    }

    const updated = db
      .update(settings)
      .set(parsed.data)
      .where(eq(settings.memberId, memberId))
      .returning()
      .get();

    return c.json(updated);
  });

  return app;
}
