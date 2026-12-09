import { Hono } from 'hono';
import { cors } from 'hono/cors';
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

export function createApp(db: AppDatabase) {
  const app = new Hono();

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

  app.onError((err, c) => {
    console.error('[API Error]', err);
    return c.json({ error: 'Internal server error' }, 500);
  });

  app.get('/api/health', (c) => c.json({ ok: true }));

  app.route('/api/settings', createSettingsRoutes(db));
  app.route('/api/accounts', createAccountsRoutes(db));
  app.route('/api', createCategoriesRoutes(db));
  app.route('/api/transactions', createTransactionsRoutes(db));
  app.route('/api/budgets', createBudgetsRoutes(db));
  app.route('/api/reports', createReportsRoutes(db));
  app.route('/api/rules', createRulesRoutes(db));
  app.route('/api/recurring', createRecurringRoutes(db));
  app.route('/api', createImportsRoutes(db));

  return app;
}
