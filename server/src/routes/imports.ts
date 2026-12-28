import { Hono, type Context } from 'hono';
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
  ImportError,
  importErrorStatus,
  listImportProfiles,
  previewImport,
  updateImportProfile,
} from '../services/importService.js';

function handleImportError(c: Context<AppEnv>, err: unknown): Response {
  if (err instanceof ImportError) {
    return c.json({ error: err.message }, importErrorStatus(err));
  }
  throw err;
}

export function createImportsRoutes() {
  const app = new Hono<AppEnv>();

  app.get('/import-profiles', (c) => {
    return c.json(listImportProfiles(c.get('workspace')));
  });

  app.post('/import-profiles', async (c) => {
    const parsed = await parseJsonBody(c, createImportProfileSchema);
    if (!parsed.ok) return parsed.response;

    try {
      const created = createImportProfile(c.get('workspace'), parsed.data);
      return c.json(created, 201);
    } catch (err) {
      return handleImportError(c, err);
    }
  });

  app.patch('/import-profiles/:id', async (c) => {
    const parsed = await parseJsonBody(c, updateImportProfileSchema);
    if (!parsed.ok) return parsed.response;

    try {
      const updated = updateImportProfile(c.get('workspace'), c.req.param('id'), parsed.data);
      return c.json(updated);
    } catch (err) {
      return handleImportError(c, err);
    }
  });

  app.delete('/import-profiles/:id', (c) => {
    try {
      return c.json(deleteImportProfile(c.get('workspace'), c.req.param('id')));
    } catch (err) {
      return handleImportError(c, err);
    }
  });

  const importBodyLimit = bodyLimit({
    maxSize: 10 * 1024 * 1024, // 10 MB
    onError: (c) => c.json({ error: 'Import payload exceeds the 10 MB limit' }, 413),
  });

  app.post('/imports/preview', importBodyLimit, async (c) => {
    const parsed = await parseJsonBody(c, importPreviewRequestSchema);
    if (!parsed.ok) return parsed.response;

    try {
      const preview = previewImport(c.get('workspace'), parsed.data);
      return c.json(preview);
    } catch (err) {
      return handleImportError(c, err);
    }
  });

  app.post('/imports/commit', importBodyLimit, async (c) => {
    const parsed = await parseJsonBody(c, importCommitRequestSchema);
    if (!parsed.ok) return parsed.response;

    try {
      const result = commitImport(c.get('workspace'), parsed.data);
      return c.json(result, 201);
    } catch (err) {
      return handleImportError(c, err);
    }
  });

  return app;
}
