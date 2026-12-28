import { Hono, type Context } from 'hono';
import type { AppEnv } from '../middleware/auth.js';
import {
  ReportingError,
  reportingErrorStatus,
  computeOverview,
  computeTrends,
} from '../services/reportingService.js';

function handleReportingError(c: Context<AppEnv>, err: unknown) {
  if (err instanceof ReportingError) {
    return c.json({ error: err.message }, reportingErrorStatus(err));
  }
  throw err;
}

export function createReportsRoutes() {
  const app = new Hono<AppEnv>();

  app.get('/overview', (c) => {
    const ws = c.get('workspace');
    try {
      return c.json(computeOverview(ws, c.req.query('month')));
    } catch (err) {
      return handleReportingError(c, err);
    }
  });

  app.get('/trends', (c) => {
    const ws = c.get('workspace');
    try {
      return c.json(computeTrends(ws, c.req.query('months'), c.req.query('endMonth')));
    } catch (err) {
      return handleReportingError(c, err);
    }
  });

  return app;
}
