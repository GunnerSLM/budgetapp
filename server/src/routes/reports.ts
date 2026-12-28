import { Hono, type Context } from 'hono';
import { currentYearMonth, yearMonthSchema } from '@budgetapp/shared';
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
    const month = c.req.query('month') ?? currentYearMonth();
    if (!yearMonthSchema.safeParse(month).success) {
      return c.json({ error: 'Invalid month format. Expected YYYY-MM.' }, 400);
    }

    try {
      return c.json(computeOverview(ws, month));
    } catch (err) {
      return handleReportingError(c, err);
    }
  });

  app.get('/trends', (c) => {
    const ws = c.get('workspace');
    const monthsParam = c.req.query('months') ?? '6';
    if (monthsParam !== '6' && monthsParam !== '12') {
      return c.json({ error: 'Invalid months parameter. Expected 6 or 12.' }, 400);
    }
    const months = Number(monthsParam) as 6 | 12;

    const endMonth = c.req.query('endMonth') ?? currentYearMonth();
    if (!yearMonthSchema.safeParse(endMonth).success) {
      return c.json({ error: 'Invalid endMonth format. Expected YYYY-MM.' }, 400);
    }

    try {
      return c.json(computeTrends(ws, months, endMonth));
    } catch (err) {
      return handleReportingError(c, err);
    }
  });

  return app;
}
