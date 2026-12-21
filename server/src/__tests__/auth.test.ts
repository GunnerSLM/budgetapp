import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type Database from 'better-sqlite3';
import { createDatabase, type AppDatabase } from '../db/index.js';
import { createApp } from '../app.js';

describe('Reverse-proxy authentication & Member provisioning', () => {
  let sqlite: Database.Database;
  let db: AppDatabase;

  beforeEach(() => {
    const conn = createDatabase(':memory:');
    sqlite = conn.sqlite;
    db = conn.db;
  });

  afterEach(() => {
    sqlite.close();
  });

  it('promotes the first proxy-authenticated identity to Owner, seeds defaults, and auto-provisions subsequent Members', async () => {
    const app = createApp(db, {
      clientDistDir: null,
      authConfig: {
        trustProxy: true,
        nodeEnv: 'production',
      },
    });

    // Missing header -> 401
    const unauth = await app.request('/api/me');
    expect(unauth.status).toBe(401);

    // /api/health stays unauthenticated
    const health = await app.request('/api/health');
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ ok: true });

    // First identity becomes Owner and seeds starter categories & settings
    const firstRes = await app.request('/api/me', {
      headers: {
        'Remote-User': 'alice',
        'Remote-Email': 'alice@example.com',
        'Remote-Name': 'Alice Owner',
      },
    });
    expect(firstRes.status).toBe(200);
    const alice = await firstRes.json();
    expect(alice).toMatchObject({
      externalIdentity: 'alice',
      email: 'alice@example.com',
      displayName: 'Alice Owner',
      role: 'owner',
      isActive: true,
    });

    // Verify starter categories and settings were seeded on provisioning
    const settingsRes = await app.request('/api/settings', {
      headers: { 'Remote-User': 'alice' },
    });
    expect(settingsRes.status).toBe(200);
    expect((await settingsRes.json()).currencyCode).toBe('USD');

    const catsRes = await app.request('/api/categories', {
      headers: { 'Remote-User': 'alice' },
    });
    expect(catsRes.status).toBe(200);
    expect((await catsRes.json()).length).toBeGreaterThanOrEqual(5);

    // Subsequent identity is auto-provisioned as Member
    const secondRes = await app.request('/api/me', {
      headers: {
        'Remote-User': 'bob',
        'Remote-Email': 'bob@example.com',
      },
    });
    expect(secondRes.status).toBe(200);
    const bob = await secondRes.json();
    expect(bob).toMatchObject({
      externalIdentity: 'bob',
      email: 'bob@example.com',
      displayName: 'bob@example.com', // falls back to email when Remote-Name is omitted
      role: 'member',
      isActive: true,
    });

    // Third identity without email or name falls back to externalIdentity
    const thirdRes = await app.request('/api/me', {
      headers: { 'Remote-User': 'carol' },
    });
    expect(thirdRes.status).toBe(200);
    const carol = await thirdRes.json();
    expect(carol).toMatchObject({
      externalIdentity: 'carol',
      email: null,
      displayName: 'carol',
      role: 'member',
    });

    // Subsequent request for Alice returns the same Member ID (no duplicates)
    const repeatRes = await app.request('/api/me', {
      headers: { 'Remote-User': 'alice' },
    });
    expect(repeatRes.status).toBe(200);
    expect((await repeatRes.json()).id).toBe(alice.id);
  });

  it('supports custom configurable identity header names', async () => {
    const app = createApp(db, {
      clientDistDir: null,
      authConfig: {
        trustProxy: true,
        nodeEnv: 'production',
        headerUser: 'X-Auth-User',
        headerEmail: 'X-Auth-Email',
        headerName: 'X-Auth-Display-Name',
      },
    });

    // Default Remote-User header is ignored when custom header is configured
    const wrongHeader = await app.request('/api/me', {
      headers: { 'Remote-User': 'alice' },
    });
    expect(wrongHeader.status).toBe(401);

    const ok = await app.request('/api/me', {
      headers: {
        'X-Auth-User': 'dana',
        'X-Auth-Email': 'dana@home.arpa',
        'X-Auth-Display-Name': 'Dana',
      },
    });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({
      externalIdentity: 'dana',
      email: 'dana@home.arpa',
      displayName: 'Dana',
      role: 'owner',
    });
  });

  it('enforces TRUST_PROXY=true in production and ignores DEV_AUTH_* in production', async () => {
    const app = createApp(db, {
      clientDistDir: null,
      authConfig: {
        trustProxy: false,
        nodeEnv: 'production',
        devAuthUser: 'dev-user',
        devAuthEmail: 'dev@example.com',
        devAuthName: 'Dev User',
      },
    });

    // Even with spoofed proxy headers and DEV_AUTH_*, production without TRUST_PROXY=true rejects
    const res = await app.request('/api/me', {
      headers: {
        'Remote-User': 'spoofed-owner',
        'Remote-Email': 'spoof@evil.test',
      },
    });
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error).toContain('TRUST_PROXY=true');

    // Healthcheck still passes
    const health = await app.request('/api/health');
    expect(health.status).toBe(200);
  });

  it('uses DEV_AUTH_* fallback only when NODE_ENV !== production and TRUST_PROXY !== true', async () => {
    // Custom DEV_AUTH_* in development
    const devApp = createApp(db, {
      clientDistDir: null,
      authConfig: {
        trustProxy: false,
        nodeEnv: 'development',
        devAuthUser: 'dev-alice',
        devAuthEmail: 'dev-alice@local.test',
        devAuthName: 'Dev Alice',
      },
    });

    const devRes = await devApp.request('/api/me');
    expect(devRes.status).toBe(200);
    expect(await devRes.json()).toMatchObject({
      externalIdentity: 'dev-alice',
      email: 'dev-alice@local.test',
      displayName: 'Dev Alice',
      role: 'owner',
    });

    // When TRUST_PROXY=true in development, DEV_AUTH_* fallback is disabled
    const proxyDevApp = createApp(db, {
      clientDistDir: null,
      authConfig: {
        trustProxy: true,
        nodeEnv: 'development',
        devAuthUser: 'dev-alice',
      },
    });

    const missingHeaderRes = await proxyDevApp.request('/api/me');
    expect(missingHeaderRes.status).toBe(401);

    // Explicit empty DEV_AUTH_USER rejects with 401
    const emptyDevApp = createApp(db, {
      clientDistDir: null,
      authConfig: {
        trustProxy: false,
        nodeEnv: 'development',
        devAuthUser: '',
      },
    });
    const emptyRes = await emptyDevApp.request('/api/me');
    expect(emptyRes.status).toBe(401);
  });

  it('enforces Owner-only admin endpoints, Member deactivation/reactivation, and self-protection', async () => {
    const app = createApp(db, {
      clientDistDir: null,
      authConfig: {
        trustProxy: true,
        nodeEnv: 'production',
      },
    });

    const ownerHeaders = {
      'Remote-User': 'owner-1',
      'Remote-Email': 'owner@home.arpa',
      'Remote-Name': 'Household Owner',
    };
    const memberHeaders = {
      'Remote-User': 'member-1',
      'Remote-Email': 'member@home.arpa',
      'Remote-Name': 'Family Member',
    };

    const owner = await (await app.request('/api/me', { headers: ownerHeaders })).json();
    const member = await (await app.request('/api/me', { headers: memberHeaders })).json();
    expect(owner.role).toBe('owner');
    expect(member.role).toBe('member');

    // Non-owner cannot access admin endpoints
    expect((await app.request('/api/admin/members', { headers: memberHeaders })).status).toBe(403);
    expect(
      (
        await app.request(`/api/admin/members/${owner.id}`, {
          method: 'PATCH',
          headers: { ...memberHeaders, 'content-type': 'application/json' },
          body: JSON.stringify({ isActive: false }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await app.request(`/api/admin/members/${owner.id}`, {
          method: 'DELETE',
          headers: memberHeaders,
        })
      ).status,
    ).toBe(403);

    // Owner lists all members
    const listRes = await app.request('/api/admin/members', { headers: ownerHeaders });
    expect(listRes.status).toBe(200);
    const list = await listRes.json();
    expect(list).toHaveLength(2);
    expect(list[0].id).toBe(owner.id);
    expect(list[1].id).toBe(member.id);

    // Owner cannot deactivate or remove themselves
    const selfDeactivate = await app.request(`/api/admin/members/${owner.id}`, {
      method: 'PATCH',
      headers: { ...ownerHeaders, 'content-type': 'application/json' },
      body: JSON.stringify({ isActive: false }),
    });
    expect(selfDeactivate.status).toBe(400);
    expect(await selfDeactivate.json()).toEqual({
      error: 'Owner cannot deactivate their own Member access',
    });

    const selfDelete = await app.request(`/api/admin/members/${owner.id}`, {
      method: 'DELETE',
      headers: ownerHeaders,
    });
    expect(selfDelete.status).toBe(400);
    expect(await selfDelete.json()).toEqual({
      error: 'Owner cannot remove their own Member access',
    });

    // Empty PATCH returns 400; nonexistent ID returns 404
    const emptyPatch = await app.request(`/api/admin/members/${member.id}`, {
      method: 'PATCH',
      headers: { ...ownerHeaders, 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(emptyPatch.status).toBe(400);

    const notFoundPatch = await app.request('/api/admin/members/nonexistent-id', {
      method: 'PATCH',
      headers: { ...ownerHeaders, 'content-type': 'application/json' },
      body: JSON.stringify({ isActive: false }),
    });
    expect(notFoundPatch.status).toBe(404);

    // Owner deactivates Member -> Member gets 403 on all protected endpoints
    const deactivateRes = await app.request(`/api/admin/members/${member.id}`, {
      method: 'PATCH',
      headers: { ...ownerHeaders, 'content-type': 'application/json' },
      body: JSON.stringify({ isActive: false }),
    });
    expect(deactivateRes.status).toBe(200);
    expect((await deactivateRes.json()).isActive).toBe(false);

    expect((await app.request('/api/me', { headers: memberHeaders })).status).toBe(403);
    expect((await app.request('/api/settings', { headers: memberHeaders })).status).toBe(403);

    // Owner reactivates Member -> Member regains access
    const reactivateRes = await app.request(`/api/admin/members/${member.id}`, {
      method: 'PATCH',
      headers: { ...ownerHeaders, 'content-type': 'application/json' },
      body: JSON.stringify({ isActive: true }),
    });
    expect(reactivateRes.status).toBe(200);
    expect((await reactivateRes.json()).isActive).toBe(true);
    expect((await app.request('/api/me', { headers: memberHeaders })).status).toBe(200);

    // Owner removes Member
    const deleteRes = await app.request(`/api/admin/members/${member.id}`, {
      method: 'DELETE',
      headers: ownerHeaders,
    });
    expect(deleteRes.status).toBe(200);
    expect(await deleteRes.json()).toEqual({ deleted: true, id: member.id });

    const listAfterDelete = await (
      await app.request('/api/admin/members', { headers: ownerHeaders })
    ).json();
    expect(listAfterDelete).toHaveLength(1);
    expect(listAfterDelete[0].id).toBe(owner.id);
  });

  it('returns 503 from /api/health when the SQLite database is unavailable', async () => {
    const isolated = createDatabase(':memory:');
    const app = createApp(isolated.db, {
      clientDistDir: null,
      authConfig: {
        trustProxy: true,
        nodeEnv: 'production',
      },
    });

    const healthy = await app.request('/api/health');
    expect(healthy.status).toBe(200);
    expect(await healthy.json()).toEqual({ ok: true });

    isolated.sqlite.close();

    const unhealthy = await app.request('/api/health');
    expect(unhealthy.status).toBe(503);
    expect(await unhealthy.json()).toEqual({ ok: false, error: 'Database unavailable' });
  });
});
