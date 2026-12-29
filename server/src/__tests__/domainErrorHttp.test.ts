import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import { createDatabase, type AppDatabase } from '../db/index.js';
import { createApp } from '../app.js';
import { DomainError } from '../lib/domainError.js';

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

describe('Central HTTP DomainError translation seam (app.onError)', () => {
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

    await app.request('/api/me', { headers: ownerHeaders });
    await app.request('/api/me', { headers: memberHeaders });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    sqlite.close();
  });

  it('translates DomainError codes (VALIDATION -> 400, NOT_FOUND -> 404, CONFLICT -> 409) without error-level stack logs', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    // VALIDATION -> 400 on Member route (invalid month query)
    const badMonth = await app.request('/api/reports/overview?month=not-a-month', {
      headers: memberHeaders,
    });
    expect(badMonth.status).toBe(400);
    expect(await badMonth.json()).toEqual({
      error: 'Invalid month format. Expected YYYY-MM.',
    });

    // VALIDATION -> 400 on Owner route (Database Inspector allowlist)
    const badTable = await app.request('/api/owner/data/tables/sqlite_master', {
      headers: ownerHeaders,
    });
    expect(badTable.status).toBe(400);
    expect(await badTable.json()).toMatchObject({ error: expect.any(String) });

    // NOT_FOUND -> 404 on Member route
    const missingTx = await app.request('/api/transactions/nonexistent-id', {
      headers: memberHeaders,
    });
    expect(missingTx.status).toBe(404);
    expect(await missingTx.json()).toEqual({ error: 'Transaction not found' });

    // NOT_FOUND -> 404 on Owner route
    const missingMember = await app.request('/api/owner/members/nonexistent-member', {
      method: 'PATCH',
      headers: { ...ownerHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ isActive: false }),
    });
    expect(missingMember.status).toBe(404);
    expect(await missingMember.json()).toEqual({ error: 'Member not found' });

    // CONFLICT -> 409 when deleting a category referenced by a Category Split
    const acctRes = await app.request('/api/accounts', {
      method: 'POST',
      headers: { ...memberHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Checking',
        type: 'checking',
        openingBalanceCents: 10000,
        openingBalanceDate: '2026-01-01',
      }),
    });
    expect(acctRes.status).toBe(201);
    const account = await acctRes.json();

    const groupRes = await app.request('/api/category-groups', {
      method: 'POST',
      headers: { ...memberHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Living', kind: 'expense' }),
    });
    expect(groupRes.status).toBe(201);
    const group = await groupRes.json();

    const cat1Res = await app.request('/api/categories', {
      method: 'POST',
      headers: { ...memberHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ groupId: group.id, name: 'Groceries' }),
    });
    expect(cat1Res.status).toBe(201);
    const cat1 = await cat1Res.json();

    const cat2Res = await app.request('/api/categories', {
      method: 'POST',
      headers: { ...memberHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ groupId: group.id, name: 'Household' }),
    });
    expect(cat2Res.status).toBe(201);
    const cat2 = await cat2Res.json();

    const splitRes = await app.request('/api/transactions', {
      method: 'POST',
      headers: { ...memberHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        accountId: account.id,
        date: '2026-01-15',
        payee: 'Supermarket',
        amountCents: -5000,
        splits: [
          { categoryId: cat1.id, amountCents: -3000 },
          { categoryId: cat2.id, amountCents: -2000 },
        ],
      }),
    });
    expect(splitRes.status).toBe(201);

    const conflictRes = await app.request(`/api/categories/${cat1.id}`, {
      method: 'DELETE',
      headers: memberHeaders,
    });
    expect(conflictRes.status).toBe(409);
    expect(await conflictRes.json()).toMatchObject({ error: expect.any(String) });

    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('translates unguarded DomainError thrown from a route handler directly via app.onError', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const freshApp = createApp(db, {
      clientDistDir: null,
      authConfig: { trustProxy: true, nodeEnv: 'production' },
    });

    freshApp.get('/api/_test/domain-validation', () => {
      throw new DomainError('VALIDATION', 'Invalid domain input');
    });
    freshApp.get('/api/_test/domain-not-found', () => {
      throw new DomainError('NOT_FOUND', 'Missing domain entity');
    });
    freshApp.get('/api/_test/domain-conflict', () => {
      throw new DomainError('CONFLICT', 'Conflicting domain state');
    });

    const r400 = await freshApp.request('/api/_test/domain-validation', { headers: memberHeaders });
    expect(r400.status).toBe(400);
    expect(await r400.json()).toEqual({ error: 'Invalid domain input' });

    const r404 = await freshApp.request('/api/_test/domain-not-found', { headers: memberHeaders });
    expect(r404.status).toBe(404);
    expect(await r404.json()).toEqual({ error: 'Missing domain entity' });

    const r409 = await freshApp.request('/api/_test/domain-conflict', { headers: memberHeaders });
    expect(r409.status).toBe(409);
    expect(await r409.json()).toEqual({ error: 'Conflicting domain state' });

    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('returns sanitized 500 and logs unexpected non-DomainError failures', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const freshApp = createApp(db, {
      clientDistDir: null,
      authConfig: { trustProxy: true, nodeEnv: 'production' },
    });

    freshApp.get('/api/_test/unexpected-boom', () => {
      throw new Error('SQLITE_CORRUPT: secret internal detail');
    });

    const res = await freshApp.request('/api/_test/unexpected-boom', { headers: memberHeaders });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Internal server error' });
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });
});
