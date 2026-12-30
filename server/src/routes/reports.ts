import { Hono } from 'hono';
import type { AppEnv } from '../middleware/auth.js';
import { computeOverview, computeTrends } from '../services/reportingService.js';

export function createReportsRoutes() {
  const app = new Hono<AppEnv>();

  app.get('/overview', (c) => {
    return c.json(computeOverview(c.get('workspace'), c.req.query('month')));
  });

  app.get('/trends', (c) => {
    return c.json(computeTrends(c.get('workspace'), c.req.query('months'), c.req.query('endMonth')));
  });

  return app;
}
