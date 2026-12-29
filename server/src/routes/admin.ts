import { Hono } from 'hono';
import { stream } from 'hono/streaming';
import type { AppDatabase } from '../db/index.js';
import { requireOwner, type AppEnv } from '../middleware/auth.js';
import { createHouseholdBackupSnapshot } from '../services/memberService.js';
import {
  DatabaseInspectorError,
  databaseInspectorErrorStatus,
  getDatabaseOverview,
  queryInspectorTable,
} from '../services/databaseInspectorService.js';

export function createAdminRoutes(db: AppDatabase) {
  const app = new Hono<AppEnv>();

  app.get('/backup', requireOwner, async (c) => {
    const snapshot = await createHouseholdBackupSnapshot(db);

    c.header('Content-Type', 'application/x-sqlite3');
    c.header('Content-Disposition', `attachment; filename="${snapshot.filename}"`);
    c.header('Content-Length', String(snapshot.sizeBytes));
    c.header('Cache-Control', 'no-store');

    return stream(c, async (s) => {
      const readStream = snapshot.createReadStream();
      s.onAbort(() => {
        readStream.destroy();
      });

      try {
        for await (const chunk of readStream) {
          await s.write(chunk as Uint8Array);
        }
      } finally {
        readStream.destroy();
        await snapshot.cleanup();
      }
    });
  });

  app.get('/data/overview', requireOwner, (c) => {
    c.header('Cache-Control', 'no-store');
    return c.json(getDatabaseOverview(db));
  });

  app.get('/data/tables/:table', requireOwner, (c) => {
    c.header('Cache-Control', 'no-store');
    const table = c.req.param('table');
    const limitRaw = c.req.query('limit');
    const offsetRaw = c.req.query('offset');
    const sortBy = c.req.query('sortBy');
    const sortDirRaw = c.req.query('sortDir');
    const memberId = c.req.query('memberId');
    const search = c.req.query('search');

    const limit = limitRaw !== undefined ? Number(limitRaw) : undefined;
    const offset = offsetRaw !== undefined ? Number(offsetRaw) : undefined;
    const sortDir = sortDirRaw === 'asc' || sortDirRaw === 'desc' ? sortDirRaw : undefined;

    try {
      const result = queryInspectorTable(db, table, {
        limit,
        offset,
        sortBy,
        sortDir,
        memberId,
        search,
      });
      return c.json(result);
    } catch (err) {
      if (err instanceof DatabaseInspectorError) {
        return c.json({ error: err.message }, databaseInspectorErrorStatus(err));
      }
      throw err;
    }
  });

  return app;
}
