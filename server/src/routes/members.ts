import { Hono } from 'hono';
import { eq } from 'drizzle-orm';
import { updateMemberSchema } from '@budgetapp/shared';
import type { AppDatabase } from '../db/index.js';
import { members, transactions } from '../db/schema.js';
import { hasPatchValues, parseJsonBody } from '../lib/http.js';
import { requireOwner, type AppEnv } from '../middleware/auth.js';
import { findMemberById, listMembers } from '../services/memberService.js';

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
    const id = c.req.param('id');
    const currentMember = c.get('member');

    const parsed = await parseJsonBody(c, updateMemberSchema);
    if (!parsed.ok) return parsed.response;

    if (!hasPatchValues(parsed.data)) {
      return c.json({ error: 'No fields provided to update' }, 400);
    }

    const target = findMemberById(db, id);
    if (!target) {
      return c.json({ error: 'Member not found' }, 404);
    }

    if (target.id === currentMember.id && parsed.data.isActive === false) {
      return c.json({ error: 'Owner cannot deactivate their own account' }, 400);
    }

    const updateValues: Partial<typeof members.$inferInsert> = {};
    if (parsed.data.isActive !== undefined) {
      updateValues.isActive = parsed.data.isActive;
    }
    if (parsed.data.displayName !== undefined) {
      updateValues.displayName = parsed.data.displayName;
    }

    db.update(members).set(updateValues).where(eq(members.id, id)).run();

    const updated = findMemberById(db, id);
    return c.json(updated);
  });

  app.delete('/admin/members/:id', (c) => {
    const id = c.req.param('id');
    const currentMember = c.get('member');

    const target = findMemberById(db, id);
    if (!target) {
      return c.json({ error: 'Member not found' }, 404);
    }

    if (target.id === currentMember.id) {
      return c.json({ error: 'Owner cannot remove their own account' }, 400);
    }

    db.transaction((tx) => {
      // Delete member's transactions first so transaction_splits (ON DELETE CASCADE from transactions,
      // ON DELETE RESTRICT from categories) are removed before categories cascade-delete.
      tx.delete(transactions).where(eq(transactions.memberId, id)).run();
      tx.delete(members).where(eq(members.id, id)).run();
    });
    return c.json({ deleted: true, id });
  });

  return app;
}
