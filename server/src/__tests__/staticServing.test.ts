import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase } from '../db/index.js';
import { createApp } from '../app.js';

describe('Static asset serving and SPA fallback', () => {
  let tmpDir: string;
  let sqlite: ReturnType<typeof createDatabase>['sqlite'];
  let db: ReturnType<typeof createDatabase>['db'];

  beforeEach(() => {
    const conn = createDatabase(':memory:');
    sqlite = conn.sqlite;
    db = conn.db;

    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'budgetapp-static-test-'));
    fs.mkdirSync(path.join(tmpDir, 'assets'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, 'index.html'),
      '<!doctype html><html><body><div id="root">BudgetApp SPA</div></body></html>',
    );
    fs.writeFileSync(path.join(tmpDir, 'assets', 'app.js'), 'console.log("budgetapp");');
  });

  afterEach(() => {
    sqlite.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('serves index.html at root, static assets, and SPA fallback for client routes', async () => {
    const app = createApp(db, { clientDistDir: tmpDir });

    const rootRes = await app.request('/');
    expect(rootRes.status).toBe(200);
    expect(rootRes.headers.get('content-type')).toContain('text/html');
    expect(await rootRes.text()).toContain('BudgetApp SPA');

    const assetRes = await app.request('/assets/app.js');
    expect(assetRes.status).toBe(200);
    expect(assetRes.headers.get('content-type')).toMatch(/javascript/);
    expect(await assetRes.text()).toBe('console.log("budgetapp");');

    const spaRouteRes = await app.request('/transactions?month=2026-12');
    expect(spaRouteRes.status).toBe(200);
    expect(spaRouteRes.headers.get('content-type')).toContain('text/html');
    expect(await spaRouteRes.text()).toContain('BudgetApp SPA');
  });

  it('keeps /api/* routes working and returns 404 for unknown /api/* paths', async () => {
    const app = createApp(db, { clientDistDir: tmpDir });

    const healthRes = await app.request('/api/health');
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toEqual({ ok: true });

    const missingApiRes = await app.request('/api/does-not-exist');
    expect(missingApiRes.status).toBe(404);
    expect(await missingApiRes.text()).not.toContain('BudgetApp SPA');

    const postNonApiRes = await app.request('/transactions', { method: 'POST' });
    expect(postNonApiRes.status).toBe(404);
  });

  it('disables static serving cleanly when clientDistDir is missing or null', async () => {
    const appNull = createApp(db, { clientDistDir: null });
    expect((await appNull.request('/')).status).toBe(404);
    expect((await appNull.request('/api/health')).status).toBe(200);

    const appMissing = createApp(db, { clientDistDir: path.join(tmpDir, 'nonexistent') });
    expect((await appMissing.request('/')).status).toBe(404);
    expect((await appMissing.request('/api/health')).status).toBe(200);
  });
});
