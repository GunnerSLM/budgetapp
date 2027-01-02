import { ApiError } from '../lib/api';
import { accountHandlers } from './handlers/accounts';
import { budgetHandlers } from './handlers/budgets';
import { categoryHandlers } from './handlers/categories';
import { importHandlers } from './handlers/imports';
import { overviewHandlers } from './handlers/overview';
import { recurringHandlers } from './handlers/recurring';
import { ruleHandlers } from './handlers/rules';
import { sessionHandlers } from './handlers/session';
import { transactionHandlers } from './handlers/transactions';
import { trendsHandlers } from './handlers/trends';
import type { DemoRequest, DemoRouteContext, DemoRouteHandler } from './types';

export const demoRouteHandlers: readonly DemoRouteHandler[] = [
  ...sessionHandlers,
  ...accountHandlers,
  ...categoryHandlers,
  ...transactionHandlers,
  ...budgetHandlers,
  ...overviewHandlers,
  ...trendsHandlers,
  ...ruleHandlers,
  ...recurringHandlers,
  ...importHandlers,
];

export function dispatchDemoRequest(ctx: DemoRouteContext, req: DemoRequest): unknown {
  const method = req.method.toUpperCase();
  for (const handler of demoRouteHandlers) {
    if (handler.method !== '*' && handler.method !== method) continue;
    const match = req.path.match(handler.pattern);
    if (match) {
      return handler.handle(ctx, req, match);
    }
  }
  throw new ApiError(`Not found: ${method} ${req.path}`, 404);
}
