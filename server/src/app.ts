import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { serveStatic } from '@hono/node-server/serve-static';
import type { AppDatabase } from './db/index.js';
import { DomainError, type DomainErrorCode } from './lib/domainError.js';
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
import { createOwnerRoutes } from './routes/owner.js';
import {
  createAuthMiddleware,
  getUnauthenticatedRedirectUrl,
  resolveAuthConfig,
  type AppEnv,
  type AuthConfig,
} from './middleware/auth.js';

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

const DOMAIN_ERROR_STATUS: Record<DomainErrorCode, 400 | 404 | 409> = {
  VALIDATION: 400,
  NOT_FOUND: 404,
  CONFLICT: 409,
};

const DEMO_BUILD_META_RE =
  /<meta\s+name=["']budgetapp-build["']\s+content=["']demo["']\s*\/?>/i;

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
    if (err instanceof DomainError) {
      return c.json({ error: err.message }, DOMAIN_ERROR_STATUS[err.code]);
    }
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
  app.route('/api/owner', createOwnerRoutes(db));
  app.route('/api/settings', createSettingsRoutes());
  app.route('/api/accounts', createAccountsRoutes());
  app.route('/api', createCategoriesRoutes());
  app.route('/api/transactions', createTransactionsRoutes());
  app.route('/api/budgets', createBudgetsRoutes());
  app.route('/api/reports', createReportsRoutes());
  app.route('/api/rules', createRulesRoutes());
  app.route('/api/recurring', createRecurringRoutes());
  app.route('/api', createImportsRoutes());

  const clientDistDir =
    options.clientDistDir === undefined
      ? (process.env.CLIENT_DIST_DIR ?? DEFAULT_CLIENT_DIST_DIR)
      : options.clientDistDir;

  if (clientDistDir) {
    const resolvedDistDir = path.resolve(clientDistDir);
    const indexHtmlPath = path.join(resolvedDistDir, 'index.html');

    if (fs.existsSync(indexHtmlPath)) {
      const initialIndexHtml = fs.readFileSync(indexHtmlPath, 'utf-8');
      if (DEMO_BUILD_META_RE.test(initialIndexHtml)) {
        throw new Error(
          `Refusing to serve a demo build from ${resolvedDistDir}. Run "npm run build" to build the self-hosted client into client/dist.`,
        );
      }

      const staticRoot = path.relative(process.cwd(), resolvedDistDir) || '.';
      const staticMiddleware = serveStatic({ root: staticRoot });

      app.on(['GET', 'HEAD'], '*', async (c, next) => {
        if (isApiPath(c.req.path) || c.req.path === '/' || c.req.path === '/index.html') {
          return next();
        }
        return staticMiddleware(c, next);
      });

      app.on(['GET', 'HEAD'], '*', async (c, next) => {
        if (isApiPath(c.req.path)) {
          return next();
        }

        const redirectUrl = getUnauthenticatedRedirectUrl(
          c,
          resolveAuthConfig(options.authConfig),
        );
        if (redirectUrl) {
          return c.redirect(redirectUrl, 302);
        }

        return c.html(fs.readFileSync(indexHtmlPath, 'utf-8'));
      });
    }
  }

  return app;
}
