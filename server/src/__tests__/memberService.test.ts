import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { describe, it, expect, afterEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { createDatabase } from '../db/index.js';
import { accounts, categories, settings, transactions, transactionSplits } from '../db/schema.js';
import {
  createHouseholdBackupSnapshot,
  findMemberById,
  HouseholdError,
  householdErrorStatus,
  listMembers,
  removeMember,
  resolveOrProvisionMember,
  updateMember,
} from '../services/memberService.js';

describe('Household memberService', () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) {
      cleanup();
    }
  });

  function setupDb() {
    const { sqlite, db } = createDatabase(':memory:');
    cleanups.push(() => sqlite.close());
    return { sqlite, db };
  }

  it('provisions the first Member as Owner, claims legacy unassigned rows, and provisions subsequent Members with defaults', () => {
    const { db } = setupDb();

    // Simulate pre-existing single-user data with null memberId
    db.insert(accounts)
      .values({
        id: 'legacy-acct-1',
        name: 'Legacy Checking',
        type: 'checking',
        openingBalanceCents: 50000,
        openingBalanceDate: '2026-01-01',
        isArchived: false,
        createdAt: '2026-01-01T00:00:00.000Z',
      })
      .run();

    const owner = resolveOrProvisionMember(db, {
      externalIdentity: 'alice',
      email: 'alice@home.arpa',
      displayName: 'Alice Owner',
    });
    expect(owner.role).toBe('owner');
    expect(owner.isActive).toBe(true);

    // Repeat resolution is idempotent
    const sameOwner = resolveOrProvisionMember(db, {
      externalIdentity: 'alice',
      email: 'alice@home.arpa',
      displayName: 'Alice Owner',
    });
    expect(sameOwner.id).toBe(owner.id);

    // Legacy unassigned account was claimed by the Owner
    const allAccounts = db.select().from(accounts).all();
    expect(allAccounts).toHaveLength(1);
    expect(allAccounts[0].memberId).toBe(owner.id);

    // Second identity is provisioned as a regular Member with its own seeded settings
    const member = resolveOrProvisionMember(db, {
      externalIdentity: 'bob',
      email: 'bob@home.arpa',
      displayName: 'Bob Member',
    });
    expect(member.role).toBe('member');
    expect(member.isActive).toBe(true);

    const allSettings = db.select().from(settings).all();
    expect(allSettings.map((row) => row.memberId).sort()).toEqual([owner.id, member.id].sort());

    expect(findMemberById(db, owner.id)?.id).toBe(owner.id);
    expect(listMembers(db).map((m) => m.id)).toEqual([owner.id, member.id]);
  });

  it('updates Member fields, rejects empty patches or missing Members, and blocks Owner self-deactivation', () => {
    const { db } = setupDb();
    const owner = resolveOrProvisionMember(db, {
      externalIdentity: 'owner-1',
      email: 'owner@home.arpa',
      displayName: 'Owner One',
    });
    const member = resolveOrProvisionMember(db, {
      externalIdentity: 'member-1',
      email: 'member@home.arpa',
      displayName: 'Member One',
    });

    // Empty patch -> VALIDATION (400)
    expect(() => updateMember(db, owner.id, member.id, {})).toThrow(HouseholdError);
    try {
      updateMember(db, owner.id, member.id, {});
    } catch (err) {
      expect(err).toBeInstanceOf(HouseholdError);
      expect((err as HouseholdError).code).toBe('VALIDATION');
      expect(householdErrorStatus(err as HouseholdError)).toBe(400);
    }

    // Missing Member -> NOT_FOUND (404)
    try {
      updateMember(db, owner.id, 'missing-member-id', { isActive: false });
      expect.unreachable('Expected HouseholdError');
    } catch (err) {
      expect(err).toBeInstanceOf(HouseholdError);
      expect((err as HouseholdError).code).toBe('NOT_FOUND');
      expect(householdErrorStatus(err as HouseholdError)).toBe(404);
    }

    // Owner self-deactivation -> VALIDATION (400) with Glossary terminology
    try {
      updateMember(db, owner.id, owner.id, { isActive: false });
      expect.unreachable('Expected HouseholdError');
    } catch (err) {
      expect(err).toBeInstanceOf(HouseholdError);
      const householdErr = err as HouseholdError;
      expect(householdErr.code).toBe('VALIDATION');
      expect(householdErrorStatus(householdErr)).toBe(400);
      expect(householdErr.message).toContain('Member');
      expect(householdErr.message.toLowerCase()).not.toContain('account');
    }

    // Owner can still rename themselves
    const renamedOwner = updateMember(db, owner.id, owner.id, { displayName: 'Household Owner' });
    expect(renamedOwner.displayName).toBe('Household Owner');
    expect(renamedOwner.isActive).toBe(true);

    // Owner can deactivate and reactivate another Member
    const deactivated = updateMember(db, owner.id, member.id, {
      isActive: false,
      displayName: 'Member One (Paused)',
    });
    expect(deactivated.isActive).toBe(false);
    expect(deactivated.displayName).toBe('Member One (Paused)');

    const reactivated = updateMember(db, owner.id, member.id, { isActive: true });
    expect(reactivated.isActive).toBe(true);
  });

  it('prevents Owner self-removal and deletes a Member with split transactions without violating FK constraints or affecting other Members', () => {
    const { db } = setupDb();
    const owner = resolveOrProvisionMember(db, {
      externalIdentity: 'owner-1',
      email: 'owner@home.arpa',
      displayName: 'Owner One',
    });
    const member = resolveOrProvisionMember(db, {
      externalIdentity: 'member-1',
      email: 'member@home.arpa',
      displayName: 'Member One',
    });

    // Missing Member -> NOT_FOUND
    try {
      removeMember(db, owner.id, 'missing-member-id');
      expect.unreachable('Expected HouseholdError');
    } catch (err) {
      expect(err).toBeInstanceOf(HouseholdError);
      expect((err as HouseholdError).code).toBe('NOT_FOUND');
      expect(householdErrorStatus(err as HouseholdError)).toBe(404);
    }

    // Owner self-removal -> VALIDATION with Glossary terminology
    try {
      removeMember(db, owner.id, owner.id);
      expect.unreachable('Expected HouseholdError');
    } catch (err) {
      expect(err).toBeInstanceOf(HouseholdError);
      const householdErr = err as HouseholdError;
      expect(householdErr.code).toBe('VALIDATION');
      expect(householdErrorStatus(householdErr)).toBe(400);
      expect(householdErr.message).toContain('Member');
      expect(householdErr.message.toLowerCase()).not.toContain('account');
    }

    // Seed an Account for Owner so we verify Owner's workspace survives
    db.insert(accounts)
      .values({
        id: 'owner-acct-1',
        memberId: owner.id,
        name: 'Owner Checking',
        type: 'checking',
        openingBalanceCents: 100000,
        openingBalanceDate: '2026-01-01',
        isArchived: false,
        createdAt: '2026-01-01T00:00:00.000Z',
      })
      .run();

    // Seed an Account + split transaction referencing Member's categories (ON DELETE RESTRICT)
    db.insert(accounts)
      .values({
        id: 'member-acct-1',
        memberId: member.id,
        name: 'Member Checking',
        type: 'checking',
        openingBalanceCents: 20000,
        openingBalanceDate: '2026-01-01',
        isArchived: false,
        createdAt: '2026-01-01T00:00:00.000Z',
      })
      .run();

    const memberCategories = db
      .select()
      .from(categories)
      .where(eq(categories.memberId, member.id))
      .all();
    expect(memberCategories.length).toBeGreaterThanOrEqual(2);

    db.insert(transactions)
      .values({
        id: 'member-tx-split',
        memberId: member.id,
        accountId: 'member-acct-1',
        date: '2026-03-15',
        payee: 'Supermarket',
        amountCents: -5000,
        categoryId: null,
        isTransfer: false,
        createdAt: '2026-03-15T12:00:00.000Z',
        updatedAt: '2026-03-15T12:00:00.000Z',
      })
      .run();

    db.insert(transactionSplits)
      .values([
        {
          id: 'split-1',
          transactionId: 'member-tx-split',
          categoryId: memberCategories[0].id,
          amountCents: -3000,
          memo: 'Groceries',
        },
        {
          id: 'split-2',
          transactionId: 'member-tx-split',
          categoryId: memberCategories[1].id,
          amountCents: -2000,
          memo: 'Household supplies',
        },
      ])
      .run();

    const result = removeMember(db, owner.id, member.id);
    expect(result).toEqual({ deleted: true, id: member.id });

    // Member and their data are completely removed
    expect(findMemberById(db, member.id)).toBeUndefined();
    expect(listMembers(db).map((m) => m.id)).toEqual([owner.id]);
    expect(db.select().from(transactionSplits).all()).toEqual([]);
    expect(db.select().from(transactions).where(eq(transactions.memberId, member.id)).all()).toEqual(
      [],
    );

    // Owner's data remains intact
    const remainingAccounts = db.select().from(accounts).all();
    expect(remainingAccounts).toHaveLength(1);
    expect(remainingAccounts[0].id).toBe('owner-acct-1');
  });

  it('creates an online SQLite WAL backup snapshot, streams its bytes, and cleans up temporary files', async () => {
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'budgetapp-service-backup-'));
    cleanups.push(() => fs.rmSync(workDir, { recursive: true, force: true }));

    const liveDbPath = path.join(workDir, 'live.db');
    const { sqlite, db } = createDatabase(liveDbPath);
    cleanups.push(() => {
      if (sqlite.open) sqlite.close();
    });

    expect(String(sqlite.pragma('journal_mode', { simple: true })).toLowerCase()).toBe('wal');

    const owner = resolveOrProvisionMember(db, {
      externalIdentity: 'owner-backup',
      email: 'owner@home.arpa',
      displayName: 'Backup Owner',
    });

    db.insert(accounts)
      .values({
        id: 'backup-acct-1',
        memberId: owner.id,
        name: 'WAL Checking',
        type: 'checking',
        openingBalanceCents: 42000,
        openingBalanceDate: '2026-04-01',
        isArchived: false,
        createdAt: '2026-04-01T00:00:00.000Z',
      })
      .run();

    const listBackupTempDirs = () =>
      fs.readdirSync(os.tmpdir()).filter((entry) => entry.startsWith('budgetapp-backup-'));

    const beforeSnapshotDirs = new Set(listBackupTempDirs());
    const snapshot = await createHouseholdBackupSnapshot(db);
    const createdSnapshotDirs = listBackupTempDirs().filter(
      (entry) => !beforeSnapshotDirs.has(entry),
    );
    expect(createdSnapshotDirs).toHaveLength(1);
    const snapshotDir = path.join(os.tmpdir(), createdSnapshotDirs[0]);

    try {
      expect(snapshot.filename).toMatch(/^budget-\d{4}-\d{2}-\d{2}\.db$/);
      expect(snapshot.sizeBytes).toBeGreaterThan(0);
      expect(fs.existsSync(snapshotDir)).toBe(true);

      // Stream snapshot bytes and verify SQLite header + size
      const chunks: Buffer[] = [];
      for await (const chunk of snapshot.createReadStream()) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const bytes = Buffer.concat(chunks);
      expect(bytes.length).toBe(snapshot.sizeBytes);
      expect(bytes.subarray(0, 16).toString('utf8')).toBe('SQLite format 3\0');

      // Write streamed bytes to a test-owned file and open with better-sqlite3 to verify integrity + WAL data
      const restoredDbPath = path.join(workDir, 'restored.db');
      fs.writeFileSync(restoredDbPath, bytes);
      const restoredDb = new Database(restoredDbPath, { readonly: true });
      try {
        expect(restoredDb.pragma('integrity_check', { simple: true })).toBe('ok');
        const restoredAccounts = restoredDb
          .prepare('SELECT name, opening_balance_cents FROM accounts')
          .all() as Array<{ name: string; opening_balance_cents: number }>;
        expect(restoredAccounts).toEqual([
          { name: 'WAL Checking', opening_balance_cents: 42000 },
        ]);
      } finally {
        restoredDb.close();
      }
    } finally {
      await snapshot.cleanup();
    }

    // Cleanup removes temp directory and is idempotent
    expect(fs.existsSync(snapshotDir)).toBe(false);
    await expect(snapshot.cleanup()).resolves.toBeUndefined();

    // Error path cleans up temp directory when backup fails (e.g., closed database)
    const beforeErrorDirs = new Set(listBackupTempDirs());
    sqlite.close();
    await expect(createHouseholdBackupSnapshot(db)).rejects.toThrow();
    const leakedTempDirs = listBackupTempDirs().filter((entry) => !beforeErrorDirs.has(entry));
    expect(leakedTempDirs).toEqual([]);
  });
});
