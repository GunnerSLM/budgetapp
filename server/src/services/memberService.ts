import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { asc, count, eq, isNull } from 'drizzle-orm';
import {
  todayIsoDate,
  type Member,
  type MemberRole,
  type UpdateMemberInput,
} from '@budgetapp/shared';
import type { AppDatabase } from '../db/index.js';
import {
  accounts,
  categories,
  categorizationRules,
  categoryGroups,
  importProfiles,
  members,
  monthlyBudgets,
  recurringItems,
  settings,
  transactions,
} from '../db/schema.js';
import { seedMemberDefaults } from '../db/seed.js';
import { hasPatchValues } from '../lib/http.js';

export type HouseholdErrorCode = 'VALIDATION' | 'NOT_FOUND';

export class HouseholdError extends Error {
  constructor(
    public readonly code: HouseholdErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'HouseholdError';
  }
}

export function householdErrorStatus(error: HouseholdError): 400 | 404 {
  switch (error.code) {
    case 'VALIDATION':
      return 400;
    case 'NOT_FOUND':
      return 404;
  }
}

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

      // When provisioning the first-run Owner on an upgraded single-user database,
      // assign all legacy unassigned financial & settings rows to the Owner atomically.
      if (role === 'owner') {
        tx.update(settings).set({ memberId: created.id }).where(isNull(settings.memberId)).run();
        tx.update(accounts).set({ memberId: created.id }).where(isNull(accounts.memberId)).run();
        tx.update(categoryGroups)
          .set({ memberId: created.id })
          .where(isNull(categoryGroups.memberId))
          .run();
        tx.update(categories)
          .set({ memberId: created.id })
          .where(isNull(categories.memberId))
          .run();
        tx.update(monthlyBudgets)
          .set({ memberId: created.id })
          .where(isNull(monthlyBudgets.memberId))
          .run();
        tx.update(recurringItems)
          .set({ memberId: created.id })
          .where(isNull(recurringItems.memberId))
          .run();
        tx.update(transactions)
          .set({ memberId: created.id })
          .where(isNull(transactions.memberId))
          .run();
        tx.update(categorizationRules)
          .set({ memberId: created.id })
          .where(isNull(categorizationRules.memberId))
          .run();
        tx.update(importProfiles)
          .set({ memberId: created.id })
          .where(isNull(importProfiles.memberId))
          .run();
      }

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

export function updateMember(
  db: AppDatabase,
  actorMemberId: string,
  targetMemberId: string,
  input: UpdateMemberInput,
): Member {
  if (!hasPatchValues(input)) {
    throw new HouseholdError('VALIDATION', 'No fields provided to update');
  }

  const target = findMemberById(db, targetMemberId);
  if (!target) {
    throw new HouseholdError('NOT_FOUND', 'Member not found');
  }

  if (target.id === actorMemberId && input.isActive === false) {
    throw new HouseholdError('VALIDATION', 'Owner cannot deactivate their own Member access');
  }

  const updateValues: Partial<typeof members.$inferInsert> = {};
  if (input.isActive !== undefined) {
    updateValues.isActive = input.isActive;
  }
  if (input.displayName !== undefined) {
    updateValues.displayName = input.displayName;
  }

  db.update(members).set(updateValues).where(eq(members.id, targetMemberId)).run();

  const updated = findMemberById(db, targetMemberId);
  if (!updated) {
    throw new HouseholdError('NOT_FOUND', 'Member not found');
  }
  return updated;
}

export interface RemoveMemberResult {
  deleted: true;
  id: string;
}

export function removeMember(
  db: AppDatabase,
  actorMemberId: string,
  targetMemberId: string,
): RemoveMemberResult {
  const target = findMemberById(db, targetMemberId);
  if (!target) {
    throw new HouseholdError('NOT_FOUND', 'Member not found');
  }

  if (target.id === actorMemberId) {
    throw new HouseholdError('VALIDATION', 'Owner cannot remove their own Member access');
  }

  db.transaction((tx) => {
    // Delete Member's transactions first so transaction_splits (ON DELETE CASCADE from transactions,
    // ON DELETE RESTRICT from categories) are removed before categories cascade-delete.
    tx.delete(transactions).where(eq(transactions.memberId, targetMemberId)).run();
    tx.delete(members).where(eq(members.id, targetMemberId)).run();
  });

  return { deleted: true, id: targetMemberId };
}

export interface HouseholdBackupSnapshot {
  filePath: string;
  filename: string;
  sizeBytes: number;
  createReadStream: () => fs.ReadStream;
  cleanup: () => Promise<void>;
}

/**
 * Creates a consistent online SQLite backup snapshot (safe in WAL mode) in a temporary
 * directory and returns its metadata, stream factory, and idempotent cleanup handle.
 */
export async function createHouseholdBackupSnapshot(
  db: AppDatabase,
): Promise<HouseholdBackupSnapshot> {
  const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'budgetapp-backup-'));
  const filePath = path.join(tempDir, 'backup.db');
  const cleanup = async (): Promise<void> => {
    await fs.promises.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  };

  let sizeBytes: number;
  try {
    await db.$client.backup(filePath);
    const stat = await fs.promises.stat(filePath);
    sizeBytes = stat.size;
  } catch (err) {
    await cleanup();
    throw err;
  }

  return {
    filePath,
    filename: `budget-${todayIsoDate()}.db`,
    sizeBytes,
    createReadStream: () => fs.createReadStream(filePath),
    cleanup,
  };
}
