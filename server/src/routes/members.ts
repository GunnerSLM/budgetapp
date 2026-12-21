import { Hono, type Context } from 'hono';
import { updateMemberSchema } from '@budgetapp/shared';
import type { AppDatabase } from '../db/index.js';
import { parseJsonBody } from '../lib/http.js';
import { requireOwner, type AppEnv } from '../middleware/auth.js';
import {
  HouseholdError,
  householdErrorStatus,
  listMembers,
  removeMember,
  updateMember,
} from '../services/memberService.js';

function handleHouseholdError(c: Context<AppEnv>, err: unknown): Response {
  if (err instanceof HouseholdError) {
    return c.json({ error: err.message }, householdErrorStatus(err));
  }
  throw err;
}

export function createMembersRoutes(db: AppDatabase) {
  const app = new Hono<AppEnv>();

  app.get('/me', (c) => {
    return c.json(c.get('member'));
  });

  app.use('/admin/members', requireOwner);
  app.use('/admin/members/*', requireOwner);

  app.get('/admin/members', (c) => {
    return c.json(listMembers(db));
  });

  app.patch('/admin/members/:id', async (c) => {
    const parsed = await parseJsonBody(c, updateMemberSchema);
    if (!parsed.ok) return parsed.response;

    try {
      const updated = updateMember(db, c.get('member').id, c.req.param('id'), parsed.data);
      return c.json(updated);
    } catch (err) {
      return handleHouseholdError(c, err);
    }
  });

  app.delete('/admin/members/:id', (c) => {
    try {
      return c.json(removeMember(db, c.get('member').id, c.req.param('id')));
    } catch (err) {
      return handleHouseholdError(c, err);
    }
  });

  return app;
}
