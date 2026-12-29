import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import {
  createImportProfileSchema,
  importCommitRequestSchema,
  importPreviewRequestSchema,
  updateImportProfileSchema,
} from '@budgetapp/shared';
import { parseJsonBody } from '../lib/http.js';
import type { AppEnv } from '../middleware/auth.js';
import {
  commitImport,
  createImportProfile,
  deleteImportProfile,
  listImportProfiles,
  previewImport,
  updateImportProfile,
} from '../services/importService.js';

export function createImportsRoutes() {
  const app = new Hono<AppEnv>();

  app.get('/import-profiles', (c) => {
    return c.json(listImportProfiles(c.get('workspace')));
  });

  app.post('/import-profiles', async (c) => {
    const parsed = await parseJsonBody(c, createImportProfileSchema);
    if (!parsed.ok) return parsed.response;

    const created = createImportProfile(c.get('workspace'), parsed.data);
    return c.json(created, 201);
  });

  app.patch('/import-profiles/:id', async (c) => {
    const parsed = await parseJsonBody(c, updateImportProfileSchema);
    if (!parsed.ok) return parsed.response;

    const updated = updateImportProfile(c.get('workspace'), c.req.param('id'), parsed.data);
    return c.json(updated);
  });

  app.delete('/import-profiles/:id', (c) => {
    return c.json(deleteImportProfile(c.get('workspace'), c.req.param('id')));
  });

  const importBodyLimit = bodyLimit({
    maxSize: 10 * 1024 * 1024, // 10 MB
    onError: (c) => c.json({ error: 'Import payload exceeds the 10 MB limit' }, 413),
  });

  app.post('/imports/preview', importBodyLimit, async (c) => {
    const parsed = await parseJsonBody(c, importPreviewRequestSchema);
    if (!parsed.ok) return parsed.response;

    const preview = previewImport(c.get('workspace'), parsed.data);
    return c.json(preview);
  });

  app.post('/imports/commit', importBodyLimit, async (c) => {
    const parsed = await parseJsonBody(c, importCommitRequestSchema);
    if (!parsed.ok) return parsed.response;

    const result = commitImport(c.get('workspace'), parsed.data);
    return c.json(result, 201);
  });

  return app;
}
