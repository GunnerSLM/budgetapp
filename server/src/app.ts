import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { serveStatic } from '@hono/node-server/serve-static';
import type { AppDatabase } from './db/index.js';
import { createSettingsRoutes } from './routes/settings.js';
import { createAccountsRoutes } from './routes/accounts.js';
import { createCategoriesRoutes } from './routes/categories.js';
import { createTransactionsRoutes } from './routes/transactions.js';
import { createBudgetsRoutes } from './routes/budgets.js';
import { createReportsRoutes } from './routes/reports.js';
import { createRulesRoutes } from './routes/rules.js';
import { createRecurringRoutes } from './routes/recurring.js';
import { createImportsRoutes } from './routes/imports.js';
import { createMembersRoutes } from './routes/members.js';
import { createAdminRoutes } from './routes/admin.js';
import { createAuthMiddleware, type AppEnv, type AuthConfig } from './middleware/auth.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_CLIENT_DIST_DIR = path.resolve(__dirname, '../../client/dist');

export interface CreateAppOptions {
  /**
   * Directory containing the built client assets (including `index.html`).
   * Defaults to `process.env.CLIENT_DIST_DIR` or `<repo>/client/dist`.
   * Pass `null` to explicitly disable static serving.
   */
  clientDistDir?: string | null;
  /**
   * Optional auth configuration overrides (primarily for tests).
   */
  authConfig?: Partial<AuthConfig>;
}

function isApiPath(reqPath: string): boolean {
  return reqPath === '/api' || reqPath.startsWith('/api/');
}

export function createApp(db: AppDatabase, options: CreateAppOptions = {}) {
  const app = new Hono<AppEnv>();

  const allowedOrigins = new Set(
    (process.env.CORS_ORIGIN ?? 'http://localhost:5173,http://127.0.0.1:5173')
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean),
  );

  app.use(
    '/api/*',
    cors({
      origin: (origin) => (allowedOrigins.has(origin) ? origin : ''),
    }),
  );

  app.use('/api/*', createAuthMiddleware(db, options.authConfig));

  app.onError((err, c) => {
    console.error('[API Error]', err);
    return c.json({ error: 'Internal server error' }, 500);
  });

  app.get('/api/health', (c) => {
    try {
      db.$client.prepare('SELECT 1').get();
      return c.json({ ok: true });
    } catch {
      return c.json({ ok: false, error: 'Database unavailable' }, 503);
    }
  });

  app.route('/api', createMembersRoutes(db));
  app.route('/api/admin', createAdminRoutes(db));
  app.route('/api/settings', createSettingsRoutes(db));
  app.route('/api/accounts', createAccountsRoutes(db));
  app.route('/api', createCategoriesRoutes(db));
  app.route('/api/transactions', createTransactionsRoutes(db));
  app.route('/api/budgets', createBudgetsRoutes(db));
  app.route('/api/reports', createReportsRoutes(db));
  app.route('/api/rules', createRulesRoutes(db));
  app.route('/api/recurring', createRecurringRoutes(db));
  app.route('/api', createImportsRoutes(db));

  const clientDistDir =
    options.clientDistDir === undefined
      ? (process.env.CLIENT_DIST_DIR ?? DEFAULT_CLIENT_DIST_DIR)
      : options.clientDistDir;

  if (clientDistDir) {
    const resolvedDistDir = path.resolve(clientDistDir);
    const indexHtmlPath = path.join(resolvedDistDir, 'index.html');

    if (fs.existsSync(indexHtmlPath)) {
      const staticRoot = path.relative(process.cwd(), resolvedDistDir) || '.';
      const staticMiddleware = serveStatic({ root: staticRoot });

      app.on(['GET', 'HEAD'], '*', async (c, next) => {
        if (isApiPath(c.req.path)) {
          return next();
        }
        return staticMiddleware(c, next);
      });

      app.get('*', async (c, next) => {
        if (isApiPath(c.req.path)) {
          return next();
        }
        return c.html(fs.readFileSync(indexHtmlPath, 'utf-8'));
      });
    }
  }

  return app;
}
