import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, afterEach } from 'vitest';
import Database from 'better-sqlite3';
import { createDatabase } from '../db/index.js';
import { createApp } from '../app.js';

describe('Owner-only SQLite backup endpoint (GET /api/admin/backup)', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  function makeTempDir(prefix: string): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  }

  it('streams a valid, consistent SQLite snapshot for the Owner and rejects non-Owner Members with 403', async () => {
    const workDir = makeTempDir('budgetapp-test-wal-');
    const liveDbPath = path.join(workDir, 'live.db');
    const { sqlite, db } = createDatabase(liveDbPath);

    try {
      // Confirm live database is actually in WAL mode
      const journalMode = sqlite.pragma('journal_mode', { simple: true });
      expect(String(journalMode).toLowerCase()).toBe('wal');

      const app = createApp(db, {
        clientDistDir: null,
        authConfig: {
          trustProxy: true,
          nodeEnv: 'production',
        },
      });

      const ownerHeaders = {
        'Remote-User': 'owner-alice',
        'Remote-Email': 'alice@home.arpa',
        'Remote-Name': 'Alice Owner',
      };
      const memberHeaders = {
        'Remote-User': 'member-bob',
        'Remote-Email': 'bob@home.arpa',
        'Remote-Name': 'Bob Member',
      };

      // Provision Owner and Member
      const ownerRes = await app.request('/api/me', { headers: ownerHeaders });
      expect(ownerRes.status).toBe(200);
      expect((await ownerRes.json()).role).toBe('owner');

      const memberRes = await app.request('/api/me', { headers: memberHeaders });
      expect(memberRes.status).toBe(200);
      expect((await memberRes.json()).role).toBe('member');

      // Create an account as Owner so we verify live WAL data appears in the snapshot
      const createAccountRes = await app.request('/api/accounts', {
        method: 'POST',
        headers: { ...ownerHeaders, 'content-type': 'application/json' },
        body: JSON.stringify({
          name: 'Backup Verification Checking',
          type: 'checking',
          openingBalanceCents: 123456,
          openingBalanceDate: '2026-12-01',
        }),
      });
      expect(createAccountRes.status).toBe(201);

      // Unauthenticated request -> 401
      const unauthRes = await app.request('/api/admin/backup');
      expect(unauthRes.status).toBe(401);

      // Non-Owner Member -> 403
      const forbiddenRes = await app.request('/api/admin/backup', {
        headers: memberHeaders,
      });
      expect(forbiddenRes.status).toBe(403);
      expect(await forbiddenRes.json()).toEqual({ error: 'Owner access required' });

      // Track temp backup dirs before request
      const beforeTempDirs = new Set(
        fs.readdirSync(os.tmpdir()).filter((entry) => entry.startsWith('budgetapp-backup-')),
      );

      // Owner downloads backup -> 200 with valid SQLite file
      const backupRes = await app.request('/api/admin/backup', {
        headers: ownerHeaders,
      });
      expect(backupRes.status).toBe(200);
      expect(backupRes.headers.get('content-type')).toBe('application/x-sqlite3');
      expect(backupRes.headers.get('cache-control')).toBe('no-store');
      expect(backupRes.headers.get('content-disposition')).toMatch(
        /^attachment; filename="budget-\d{4}-\d{2}-\d{2}\.db"$/,
      );

      const bytes = Buffer.from(await backupRes.arrayBuffer());
      expect(bytes.length).toBeGreaterThan(0);
      expect(Number(backupRes.headers.get('content-length'))).toBe(bytes.length);

      // Verify SQLite magic header ("SQLite format 3\0")
      expect(bytes.subarray(0, 16).toString('utf8')).toBe('SQLite format 3\0');

      // Verify temp directory created during backup was cleaned up
      const afterTempDirs = fs
        .readdirSync(os.tmpdir())
        .filter((entry) => entry.startsWith('budgetapp-backup-') && !beforeTempDirs.has(entry));
      expect(afterTempDirs).toEqual([]);

      // Write downloaded bytes to a file and open with better-sqlite3 to verify integrity and contents
      const restoredPath = path.join(workDir, 'restored.db');
      fs.writeFileSync(restoredPath, bytes);
      const restoredDb = new Database(restoredPath, { readonly: true });
      try {
        const integrity = restoredDb.pragma('integrity_check', { simple: true });
        expect(integrity).toBe('ok');

        const members = restoredDb
          .prepare('SELECT external_identity, role FROM members ORDER BY external_identity')
          .all() as Array<{ external_identity: string; role: string }>;
        expect(members).toEqual([
          { external_identity: 'member-bob', role: 'member' },
          { external_identity: 'owner-alice', role: 'owner' },
        ]);

        const accounts = restoredDb
          .prepare('SELECT name, opening_balance_cents FROM accounts')
          .all() as Array<{ name: string; opening_balance_cents: number }>;
        expect(accounts).toEqual([
          { name: 'Backup Verification Checking', opening_balance_cents: 123456 },
        ]);
      } finally {
        restoredDb.close();
      }
    } finally {
      sqlite.close();
    }
  });
});
