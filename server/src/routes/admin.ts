import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';
import { stream } from 'hono/streaming';
import { todayIsoDate } from '@budgetapp/shared';
import type { AppDatabase } from '../db/index.js';
import { requireOwner, type AppEnv } from '../middleware/auth.js';

export function createAdminRoutes(db: AppDatabase) {
  const app = new Hono<AppEnv>();

  app.get('/backup', requireOwner, async (c) => {
    const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'budgetapp-backup-'));
    const tempFilePath = path.join(tempDir, 'backup.db');

    let fileSize: number;
    try {
      await db.$client.backup(tempFilePath);
      const stat = await fs.promises.stat(tempFilePath);
      fileSize = stat.size;
    } catch (err) {
      await fs.promises.rm(tempDir, { recursive: true, force: true }).catch(() => {});
      throw err;
    }

    const filename = `budget-${todayIsoDate()}.db`;
    c.header('Content-Type', 'application/x-sqlite3');
    c.header('Content-Disposition', `attachment; filename="${filename}"`);
    c.header('Content-Length', String(fileSize));
    c.header('Cache-Control', 'no-store');

    return stream(c, async (s) => {
      const readStream = fs.createReadStream(tempFilePath);
      s.onAbort(() => {
        readStream.destroy();
      });

      try {
        for await (const chunk of readStream) {
          await s.write(chunk as Uint8Array);
        }
      } finally {
        readStream.destroy();
        await fs.promises.rm(tempDir, { recursive: true, force: true }).catch(() => {});
      }
    });
  });

  return app;
}
