import { Hono } from 'hono';
import { stream } from 'hono/streaming';
import type { AppDatabase } from '../db/index.js';
import { requireOwner, type AppEnv } from '../middleware/auth.js';
import { createHouseholdBackupSnapshot } from '../services/memberService.js';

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

  return app;
}
