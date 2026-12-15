import { Hono } from 'hono';
import { updateSettingsSchema } from '@budgetapp/shared';
import { hasPatchValues, parseJsonBody } from '../lib/http.js';
import type { AppEnv } from '../middleware/auth.js';

export function createSettingsRoutes() {
  const app = new Hono<AppEnv>();

  app.get('/', (c) => {
    return c.json(c.get('workspace').getOrCreateSettings());
  });

  app.patch('/', async (c) => {
    const ws = c.get('workspace');
    const parsed = await parseJsonBody(c, updateSettingsSchema);
    if (!parsed.ok) return parsed.response;

    const current = ws.getOrCreateSettings();
    if (!hasPatchValues(parsed.data)) {
      return c.json(current);
    }

    return c.json(ws.updateSettings(parsed.data));
  });

  return app;
}
