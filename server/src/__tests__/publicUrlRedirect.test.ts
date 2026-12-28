import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import { createDatabase, type AppDatabase } from '../db/index.js';
import { createApp } from '../app.js';

describe('PUBLIC_URL redirect and 401 API payload behavior', () => {
  let sqlite: Database.Database;
  let db: AppDatabase;
  let tmpDir: string;

  beforeEach(() => {
    const conn = createDatabase(':memory:');
    sqlite = conn.sqlite;
    db = conn.db;

    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'budgetapp-public-url-test-'));
    fs.mkdirSync(path.join(tmpDir, 'assets'), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, 'icons'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, 'index.html'),
      '<!doctype html><html><body><div id="root">BudgetApp SPA</div></body></html>',
    );
    fs.writeFileSync(path.join(tmpDir, 'assets', 'app.js'), 'console.log("budgetapp");');
    fs.writeFileSync(
      path.join(tmpDir, 'manifest.webmanifest'),
      JSON.stringify({ name: 'BudgetApp', display: 'standalone', start_url: '/' }),
    );
    fs.writeFileSync(
      path.join(tmpDir, 'icons', 'icon-192.png'),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );
    fs.writeFileSync(path.join(tmpDir, 'sw.js'), 'self.addEventListener("install", () => {});');
  });

  afterEach(() => {
    sqlite.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('includes normalized publicUrl in 401 /api/* JSON when PUBLIC_URL is valid and omits it when absent or invalid', async () => {
    const appWithValid = createApp(db, {
      clientDistDir: tmpDir,
      authConfig: {
        trustProxy: true,
        nodeEnv: 'production',
        publicUrl: 'https://budget.tailnet.ts.net/',
      },
    });

    const resValid = await appWithValid.request('http://localhost:3001/api/me');
    expect(resValid.status).toBe(401);
    const bodyValid = await resValid.json();
    expect(bodyValid).toEqual({
      error: 'Authentication required (missing Remote-User header)',
      publicUrl: 'https://budget.tailnet.ts.net',
    });

    const appWithout = createApp(db, {
      clientDistDir: tmpDir,
      authConfig: {
        trustProxy: true,
        nodeEnv: 'production',
        publicUrl: '',
      },
    });

    const resWithout = await appWithout.request('http://localhost:3001/api/me');
    expect(resWithout.status).toBe(401);
    const bodyWithout = await resWithout.json();
    expect(bodyWithout).toEqual({
      error: 'Authentication required (missing Remote-User header)',
    });
    expect('publicUrl' in bodyWithout).toBe(false);

    for (const invalid of [
      'not-a-url',
      'javascript:alert(1)',
      'ftp://budget.tailnet.ts.net',
      '//evil.example.com',
      'https://user:pass@budget.tailnet.ts.net',
    ]) {
      const appInvalid = createApp(db, {
        clientDistDir: tmpDir,
        authConfig: {
          trustProxy: true,
          nodeEnv: 'production',
          publicUrl: invalid,
        },
      });
      const resInvalid = await appInvalid.request('http://localhost:3001/api/me');
      expect(resInvalid.status).toBe(401);
      const bodyInvalid = await resInvalid.json();
      expect('publicUrl' in bodyInvalid).toBe(false);
    }
  });

  it('redirects unauthenticated GET and HEAD SPA navigations with 302 and preserves path and query string', async () => {
    const app = createApp(db, {
      clientDistDir: tmpDir,
      authConfig: {
        trustProxy: true,
        nodeEnv: 'production',
        publicUrl: 'https://budget.tailnet.ts.net/',
      },
    });

    const rootGet = await app.request('http://localhost:3001/');
    expect(rootGet.status).toBe(302);
    expect(rootGet.headers.get('location')).toBe('https://budget.tailnet.ts.net/');

    const rootHead = await app.request('http://localhost:3001/', { method: 'HEAD' });
    expect(rootHead.status).toBe(302);
    expect(rootHead.headers.get('location')).toBe('https://budget.tailnet.ts.net/');

    const spaRouteGet = await app.request('http://budgetapp.orb.local/transactions?month=2026-12&search=coffee');
    expect(spaRouteGet.status).toBe(302);
    expect(spaRouteGet.headers.get('location')).toBe(
      'https://budget.tailnet.ts.net/transactions?month=2026-12&search=coffee',
    );

    const spaRouteHead = await app.request('http://budgetapp.orb.local/budget?month=2026-12', {
      method: 'HEAD',
    });
    expect(spaRouteHead.status).toBe(302);
    expect(spaRouteHead.headers.get('location')).toBe(
      'https://budget.tailnet.ts.net/budget?month=2026-12',
    );

    // Protocol-relative path cannot escape PUBLIC_URL origin (no open redirect)
    const protoRel = await app.request('http://localhost:3001//evil.example.com/phish?x=1');
    expect(protoRel.status).toBe(302);
    const location = protoRel.headers.get('location');
    expect(location).not.toBeNull();
    expect(new URL(location!).origin).toBe('https://budget.tailnet.ts.net');
  });

  it('prevents redirect loops when request already targets PUBLIC_URL host via Forwarded, X-Forwarded-Host, Host, or URL', async () => {
    const app = createApp(db, {
      clientDistDir: tmpDir,
      authConfig: {
        trustProxy: true,
        nodeEnv: 'production',
        publicUrl: 'https://budget.tailnet.ts.net',
      },
    });

    // RFC 7239 Forwarded header (unquoted)
    const viaForwarded = await app.request('http://127.0.0.1:3001/budget', {
      headers: {
        Host: '127.0.0.1:3001',
        Forwarded: 'for=1.2.3.4;host=budget.tailnet.ts.net;proto=https',
      },
    });
    expect(viaForwarded.status).toBe(200);
    expect(await viaForwarded.text()).toContain('BudgetApp SPA');

    // RFC 7239 Forwarded header with quoted host, default port, and uppercase parameter name
    const viaQuotedForwarded = await app.request('http://127.0.0.1:3001/', {
      headers: {
        Host: '127.0.0.1:3001',
        Forwarded: 'for="1.2.3.4,5.6.7.8"; HOST="BUDGET.TAILNET.TS.NET:443"; proto=https',
      },
    });
    expect(viaQuotedForwarded.status).toBe(200);

    // RFC 7239 multi-hop Forwarded header: first entry's host applies
    const viaMultiHopForwardedFirst = await app.request('http://127.0.0.1:3001/', {
      headers: {
        Forwarded:
          'for=1.2.3.4;host="budget.tailnet.ts.net";proto=https, for=10.0.0.2;host=127.0.0.1:3001',
      },
    });
    expect(viaMultiHopForwardedFirst.status).toBe(200);

    // RFC 7239 multi-hop Forwarded header: second entry does not suppress redirect when first entry differs
    const viaMultiHopForwardedSecondOnly = await app.request('http://127.0.0.1:3001/budget', {
      headers: {
        Forwarded:
          'for=10.0.0.2;host=budgetapp.orb.local;proto=http, for=1.2.3.4;host=budget.tailnet.ts.net',
      },
    });
    expect(viaMultiHopForwardedSecondOnly.status).toBe(302);
    expect(viaMultiHopForwardedSecondOnly.headers.get('location')).toBe(
      'https://budget.tailnet.ts.net/budget',
    );

    // Reverse proxy sets X-Forwarded-Host while Host/URL is localhost
    const viaForwardedHost = await app.request('http://127.0.0.1:3001/budget', {
      headers: {
        Host: '127.0.0.1:3001',
        'X-Forwarded-Host': 'budget.tailnet.ts.net',
      },
    });
    expect(viaForwardedHost.status).toBe(200);
    expect(await viaForwardedHost.text()).toContain('BudgetApp SPA');

    // Multi-hop X-Forwarded-Host (first value is client-facing host)
    const viaMultiForwardedHost = await app.request('http://127.0.0.1:3001/', {
      headers: {
        'X-Forwarded-Host': 'budget.tailnet.ts.net, 10.0.0.2:8080',
      },
    });
    expect(viaMultiForwardedHost.status).toBe(200);

    // Case-insensitive host and explicit default port (:443 for https)
    const viaDefaultPort = await app.request('http://127.0.0.1:3001/', {
      headers: {
        'X-Forwarded-Host': 'BUDGET.TAILNET.TS.NET:443',
      },
    });
    expect(viaDefaultPort.status).toBe(200);

    // Direct Host header matching PUBLIC_URL
    const viaHostHeader = await app.request('http://127.0.0.1:3001/transactions', {
      headers: {
        Host: 'budget.tailnet.ts.net',
      },
    });
    expect(viaHostHeader.status).toBe(200);

    // Request URL directly targeting PUBLIC_URL
    const viaRequestUrl = await app.request('https://budget.tailnet.ts.net/trends');
    expect(viaRequestUrl.status).toBe(200);

    // Non-default port must match to suppress redirect
    const appCustomPort = createApp(db, {
      clientDistDir: tmpDir,
      authConfig: {
        trustProxy: true,
        nodeEnv: 'production',
        publicUrl: 'http://budget.local:8443',
      },
    });

    const wrongPort = await appCustomPort.request('http://budget.local:3001/');
    expect(wrongPort.status).toBe(302);
    expect(wrongPort.headers.get('location')).toBe('http://budget.local:8443/');

    const samePort = await appCustomPort.request('http://127.0.0.1:3001/', {
      headers: { 'X-Forwarded-Host': 'budget.local:8443' },
    });
    expect(samePort.status).toBe(200);
  });

  it('does not redirect authenticated requests, /api/health, static/PWA assets, dev mode, or invalid PUBLIC_URL', async () => {
    const app = createApp(db, {
      clientDistDir: tmpDir,
      authConfig: {
        trustProxy: true,
        nodeEnv: 'production',
        headerUser: 'Tailscale-User-Login',
        publicUrl: 'https://budget.tailnet.ts.net',
      },
    });

    // Authenticated navigation with configured identity header -> 200 SPA HTML
    const authNav = await app.request('http://localhost:3001/budget?month=2026-12', {
      headers: { 'Tailscale-User-Login': 'alice@example.com' },
    });
    expect(authNav.status).toBe(200);
    expect(await authNav.text()).toContain('BudgetApp SPA');

    // /api/health stays 200 without auth
    const health = await app.request('http://localhost:3001/api/health');
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ ok: true });

    // Static and PWA assets remain directly accessible without auth
    for (const assetPath of [
      '/manifest.webmanifest',
      '/icons/icon-192.png',
      '/sw.js',
      '/assets/app.js',
    ]) {
      const assetRes = await app.request(`http://localhost:3001${assetPath}`);
      expect(assetRes.status).toBe(200);
    }

    // Local development mode (TRUST_PROXY=false) does not redirect even if PUBLIC_URL is set
    const devApp = createApp(db, {
      clientDistDir: tmpDir,
      authConfig: {
        trustProxy: false,
        nodeEnv: 'development',
        publicUrl: 'https://budget.tailnet.ts.net',
      },
    });
    const devNav = await devApp.request('http://localhost:3001/transactions');
    expect(devNav.status).toBe(200);
    expect(await devNav.text()).toContain('BudgetApp SPA');

    // Invalid or empty PUBLIC_URL does not crash or redirect
    for (const badUrl of ['', '   ', 'javascript:alert(1)', 'ftp://budget.tailnet.ts.net', 'not-a-url']) {
      const badApp = createApp(db, {
        clientDistDir: tmpDir,
        authConfig: {
          trustProxy: true,
          nodeEnv: 'production',
          publicUrl: badUrl,
        },
      });
      const res = await badApp.request('http://localhost:3001/budget');
      expect(res.status).toBe(200);
      expect(await res.text()).toContain('BudgetApp SPA');
    }
  });

  it('reads PUBLIC_URL from process.env when no authConfig override is provided', async () => {
    const prevTrustProxy = process.env.TRUST_PROXY;
    const prevNodeEnv = process.env.NODE_ENV;
    const prevPublicUrl = process.env.PUBLIC_URL;

    try {
      process.env.TRUST_PROXY = 'true';
      process.env.NODE_ENV = 'production';
      process.env.PUBLIC_URL = 'https://budget.tailnet.ts.net';

      const app = createApp(db, { clientDistDir: tmpDir });

      const navRes = await app.request('http://localhost:3001/settings?tab=members');
      expect(navRes.status).toBe(302);
      expect(navRes.headers.get('location')).toBe(
        'https://budget.tailnet.ts.net/settings?tab=members',
      );

      const apiRes = await app.request('http://localhost:3001/api/me');
      expect(apiRes.status).toBe(401);
      expect(await apiRes.json()).toEqual({
        error: 'Authentication required (missing Remote-User header)',
        publicUrl: 'https://budget.tailnet.ts.net',
      });
    } finally {
      if (prevTrustProxy === undefined) delete process.env.TRUST_PROXY;
      else process.env.TRUST_PROXY = prevTrustProxy;
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevPublicUrl === undefined) delete process.env.PUBLIC_URL;
      else process.env.PUBLIC_URL = prevPublicUrl;
    }
  });
});
