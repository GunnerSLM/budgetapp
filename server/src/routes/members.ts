import { Hono } from 'hono';
import { updateMemberSchema } from '@budgetapp/shared';
import type { AppDatabase } from '../db/index.js';
import { parseJsonBody } from '../lib/http.js';
import { requireOwner, type AppEnv } from '../middleware/auth.js';
import { listMembers, removeMember, updateMember } from '../services/memberService.js';

export function createMembersRoutes(db: AppDatabase) {
  const app = new Hono<AppEnv>();

  app.get('/me', (c) => {
    return c.json(c.get('member'));
  });

  app.use('/owner/members', requireOwner);
  app.use('/owner/members/*', requireOwner);

  app.get('/owner/members', (c) => {
    return c.json(listMembers(db));
  });

  app.patch('/owner/members/:id', async (c) => {
    const parsed = await parseJsonBody(c, updateMemberSchema);
    if (!parsed.ok) return parsed.response;

    const updated = updateMember(db, c.get('member').id, c.req.param('id'), parsed.data);
    return c.json(updated);
  });

  app.delete('/owner/members/:id', (c) => {
    return c.json(removeMember(db, c.get('member').id, c.req.param('id')));
  });

  return app;
}
