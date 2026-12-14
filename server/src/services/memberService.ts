import crypto from 'node:crypto';
import { asc, count, eq } from 'drizzle-orm';
import type { Member, MemberRole } from '@budgetapp/shared';
import type { AppDatabase } from '../db/index.js';
import { members } from '../db/schema.js';
import { seedMemberDefaults } from '../db/seed.js';

export interface AuthenticatedIdentity {
  externalIdentity: string;
  email: string | null;
  displayName: string;
}

export function findMemberById(db: AppDatabase, id: string): Member | undefined {
  return db.select().from(members).where(eq(members.id, id)).get();
}

export function listMembers(db: AppDatabase): Member[] {
  return db.select().from(members).orderBy(asc(members.createdAt)).all();
}

/**
 * Resolves an authenticated proxy/dev identity to a Member row, auto-provisioning
 * on first sight. The very first Member in the Household is promoted to 'owner';
 * all subsequent Members are provisioned with role 'member'.
 */
export function resolveOrProvisionMember(
  db: AppDatabase,
  identity: AuthenticatedIdentity,
): Member {
  const existing = db
    .select()
    .from(members)
    .where(eq(members.externalIdentity, identity.externalIdentity))
    .get();

  if (existing) {
    return existing;
  }

  try {
    return db.transaction((tx) => {
      const raced = tx
        .select()
        .from(members)
        .where(eq(members.externalIdentity, identity.externalIdentity))
        .get();
      if (raced) {
        return raced;
      }

      const [{ value: memberCount }] = tx.select({ value: count() }).from(members).all();
      const role: MemberRole = memberCount === 0 ? 'owner' : 'member';

      const created: Member = {
        id: crypto.randomUUID(),
        externalIdentity: identity.externalIdentity,
        email: identity.email,
        displayName: identity.displayName,
        role,
        isActive: true,
        createdAt: new Date().toISOString(),
      };

      tx.insert(members).values(created).run();
      seedMemberDefaults(tx, created.id);
      return created;
    });
  } catch (err) {
    // Handle unique constraint race if two concurrent requests arrive for the same new identity
    const raced = db
      .select()
      .from(members)
      .where(eq(members.externalIdentity, identity.externalIdentity))
      .get();
    if (raced) {
      return raced;
    }
    throw err;
  }
}
