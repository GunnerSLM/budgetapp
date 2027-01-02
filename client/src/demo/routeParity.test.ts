import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createDemoEngine } from './engine';
import { demoRouteHandlers } from './router';
import type { DemoRouteHandler } from './types';

const SERVER_SRC_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../server/src',
);

/** Served by `DemoEngine.downloadFile` rather than the JSON handler registry. */
const DOWNLOAD_ROUTES: ReadonlySet<string> = new Set(['GET /transactions/export']);

interface ServerRoute {
  method: string;
  /** Path relative to `/api`, e.g. `/transactions/:id`. */
  path: string;
}

function listRouteFiles(appSource: string): { file: string; mount: string }[] {
  const fileByFactory = new Map(
    [...appSource.matchAll(/import\s*\{\s*(\w+)\s*\}\s*from\s*'\.\/routes\/(\w+)\.js'/g)].map(
      (m) => [m[1], `${m[2]}.ts`] as const,
    ),
  );
  return [...appSource.matchAll(/app\.route\(\s*'\/api([^']*)',\s*(\w+)\(/g)].map((m) => {
    const file = fileByFactory.get(m[2]);
    if (!file) throw new Error(`Cannot resolve the route module for ${m[2]} in server/src/app.ts`);
    return { file, mount: m[1] };
  });
}

function parseRoutes(source: string, mount: string): ServerRoute[] {
  return [
    ...source.matchAll(/^\s*app\.(get|post|put|patch|delete)\(\s*(['"`])(\/[^'"`]*)\2/gm),
  ].map((m) => ({
    method: m[1].toUpperCase(),
    path: m[3] === '/' ? mount : `${mount}${m[3]}`,
  }));
}

/**
 * Requires the first matching handler to declare the route's own pattern, so a
 * missing `/transactions/payees` is not masked by `/transactions/:id`.
 */
function isHandled(route: ServerRoute, handlers: readonly DemoRouteHandler[]): boolean {
  const samplePath = route.path.replace(/:\w+/g, 'sample-id');
  const expectedPattern = new RegExp(`^${route.path.replace(/:\w+/g, '([^/]+)')}$`);
  const first = handlers.find(
    (h) => (h.method === '*' || h.method === route.method) && h.pattern.test(samplePath),
  );
  return first?.pattern.source === expectedPattern.source;
}

describe('Demo Mode route parity', () => {
  const appSource = fs.readFileSync(path.join(SERVER_SRC_DIR, 'app.ts'), 'utf8');
  const routeFiles = listRouteFiles(appSource);
  const serverRoutes = routeFiles.flatMap(({ file, mount }) =>
    parseRoutes(fs.readFileSync(path.join(SERVER_SRC_DIR, 'routes', file), 'utf8'), mount),
  );
  const memberRoutes = serverRoutes.filter((r) => !/^\/owner(?:\/|$)/.test(r.path));

  it('discovers every server route module and registration', () => {
    const onDisk = fs
      .readdirSync(path.join(SERVER_SRC_DIR, 'routes'))
      .filter((name) => name.endsWith('.ts'))
      .sort();
    expect(routeFiles.map((r) => r.file).sort()).toEqual(onDisk);

    for (const { file, mount } of routeFiles) {
      const source = fs.readFileSync(path.join(SERVER_SRC_DIR, 'routes', file), 'utf8');
      const registrations = source.match(/\bapp\.(?:get|post|put|patch|delete|on|all|route)\(/g) ?? [];
      expect(registrations.length, file).toBeGreaterThan(0);
      expect(parseRoutes(source, mount), `unparsed route registration in ${file}`).toHaveLength(
        registrations.length,
      );
    }
  });

  it('handles every Member-scoped server route in client/src/demo/handlers/', () => {
    const missing = memberRoutes
      .filter((r) => !DOWNLOAD_ROUTES.has(`${r.method} ${r.path}`))
      .filter((r) => !isHandled(r, demoRouteHandlers))
      .map((r) => `${r.method} ${r.path}`);

    expect(
      missing,
      'Add a Demo Mode handler (ordered before any overlapping :id pattern) for each server route',
    ).toEqual([]);
  });

  it('serves file-download routes through DemoEngine.downloadFile', async () => {
    const registered = new Set(memberRoutes.map((r) => `${r.method} ${r.path}`));
    const engine = createDemoEngine();
    for (const route of DOWNLOAD_ROUTES) {
      expect(registered.has(route), `stale DOWNLOAD_ROUTES entry: ${route}`).toBe(true);
      const result = await engine.downloadFile(route.replace(/^GET /, ''), 'fallback.csv');
      expect(result.blob.size).toBeGreaterThan(0);
    }
  });

  it('does not let a parameterized handler mask a missing or shadowed static route', () => {
    const byId = { method: 'GET', pattern: /^\/transactions\/([^/]+)$/, handle: () => null } as const;
    const payees = { method: 'GET', pattern: /^\/transactions\/payees$/, handle: () => null } as const;
    const route = { method: 'GET', path: '/transactions/payees' };

    expect(isHandled(route, [byId])).toBe(false);
    expect(isHandled(route, [byId, payees])).toBe(false);
    expect(isHandled(route, [payees, byId])).toBe(true);
  });
});
