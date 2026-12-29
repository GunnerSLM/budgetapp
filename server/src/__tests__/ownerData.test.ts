import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import { createDatabase, type AppDatabase } from '../db/index.js';
import { createApp } from '../app.js';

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

describe('Owner-only Database Inspector routes (/api/owner/data)', () => {
  let sqlite: Database.Database;
  let db: AppDatabase;
  let app: ReturnType<typeof createApp>;

  beforeEach(async () => {
    ({ sqlite, db } = createDatabase(':memory:'));
    app = createApp(db, {
      clientDistDir: null,
      authConfig: {
        trustProxy: true,
        nodeEnv: 'production',
      },
    });

    // Provision Owner first, then Member
    await app.request('/api/me', { headers: ownerHeaders });
    await app.request('/api/me', { headers: memberHeaders });
  });

  afterEach(() => {
    sqlite.close();
  });

  it('serves overview metadata to the Owner and rejects regular Members with 403', async () => {
    const forbidden = await app.request('/api/owner/data/overview', { headers: memberHeaders });
    expect(forbidden.status).toBe(403);

    const ok = await app.request('/api/owner/data/overview', { headers: ownerHeaders });
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect(body.tables).toHaveLength(11);
    expect(body.members).toHaveLength(2);
    expect(body.databaseSizeBytes).toBeGreaterThan(0);
  });

  it('queries allowlisted tables with query params, rejects Members with 403, and returns 400 on invalid table or sort column', async () => {
    const forbidden = await app.request('/api/owner/data/tables/members', {
      headers: memberHeaders,
    });
    expect(forbidden.status).toBe(403);

    const badTable = await app.request('/api/owner/data/tables/sqlite_master', {
      headers: ownerHeaders,
    });
    expect(badTable.status).toBe(400);

    const badSort = await app.request('/api/owner/data/tables/members?sortBy=nonexistent', {
      headers: ownerHeaders,
    });
    expect(badSort.status).toBe(400);

    const ok = await app.request(
      '/api/owner/data/tables/members?limit=1&offset=0&sortBy=display_name&sortDir=desc&search=Bob',
      { headers: ownerHeaders },
    );
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect(body.table).toBe('members');
    expect(body.total).toBe(1);
    expect(body.rows).toHaveLength(1);
    expect(body.rows[0].display_name).toBe('Bob Member');
  });
});
