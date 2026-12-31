import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, resolveConfig } from 'vite';
import { afterEach, describe, expect, it } from 'vitest';

const CLIENT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

describe('build:demo output verification', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('isolates build.outDir to dist-demo in demo mode and dist in production mode', async () => {
    const prevDemoEnv = process.env.VITE_DEMO_MODE;
    delete process.env.VITE_DEMO_MODE;
    try {
      const prodConfig = await resolveConfig(
        { root: CLIENT_DIR, configFile: path.join(CLIENT_DIR, 'vite.config.ts') },
        'build',
        'production',
      );
      const demoConfig = await resolveConfig(
        { root: CLIENT_DIR, configFile: path.join(CLIENT_DIR, 'vite.config.ts') },
        'build',
        'demo',
      );

      expect(prodConfig.build.outDir).toBe('dist');
      expect(demoConfig.build.outDir).toBe('dist-demo');
    } finally {
      if (prevDemoEnv === undefined) {
        delete process.env.VITE_DEMO_MODE;
      } else {
        process.env.VITE_DEMO_MODE = prevDemoEnv;
      }
    }
  });

  it('emits relative asset & icon paths, demo build marker, omits PWA manifest, and strips service worker registration in demo mode', async () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'budgetapp-demo-build-'));
    tempDirs.push(outDir);

    const prevDemoEnv = process.env.VITE_DEMO_MODE;
    process.env.VITE_DEMO_MODE = 'true';
    try {
      await build({
        root: CLIENT_DIR,
        configFile: path.join(CLIENT_DIR, 'vite.config.ts'),
        mode: 'demo',
        logLevel: 'silent',
        build: {
          outDir,
          emptyOutDir: true,
        },
      });
    } finally {
      if (prevDemoEnv === undefined) {
        delete process.env.VITE_DEMO_MODE;
      } else {
        process.env.VITE_DEMO_MODE = prevDemoEnv;
      }
    }

    const indexHtml = fs.readFileSync(path.join(outDir, 'index.html'), 'utf8');
    // Relative asset & icon paths
    expect(indexHtml).toMatch(/(?:src|href)="\.\/assets\//);
    expect(indexHtml).not.toMatch(/(?:src|href)="\/assets\//);
    expect(indexHtml).toContain('href="./icons/icon.svg"');
    expect(indexHtml).not.toContain('href="/icons/');
    // No PWA manifest link, and demo build marker is stamped
    expect(indexHtml).not.toContain('manifest.webmanifest');
    expect(indexHtml).toContain('<meta name="budgetapp-build" content="demo" />');
    // Demo build does not read localStorage for theme FOUC prevention
    expect(indexHtml).not.toContain('budgetapp-theme');
    expect(indexHtml).not.toContain('localStorage');

    // No service worker registration in emitted JS bundles
    const assetsDir = path.join(outDir, 'assets');
    const jsFiles = fs.readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
    expect(jsFiles.length).toBeGreaterThan(0);
    for (const file of jsFiles) {
      const code = fs.readFileSync(path.join(assetsDir, file), 'utf8');
      expect(code).not.toContain('/sw.js');
      expect(code).not.toContain('serviceWorker.register');
    }
  }, 30_000);
});
