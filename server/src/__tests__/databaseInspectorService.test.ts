import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import { DATABASE_INSPECTOR_TABLES } from '@budgetapp/shared';
import { createDatabase, type AppDatabase } from '../db/index.js';
import { DomainError } from '../lib/domainError.js';
import { resolveOrProvisionMember } from '../services/memberService.js';
import { createMemberWorkspace } from '../services/memberWorkspace.js';
import { createAccount, createTransaction } from '../services/ledgerService.js';
import {
  getDatabaseOverview,
  queryInspectorTable,
} from '../services/databaseInspectorService.js';

describe('databaseInspectorService', () => {
  let sqlite: Database.Database;
  let db: AppDatabase;

  beforeEach(() => {
    ({ sqlite, db } = createDatabase(':memory:'));
  });

  afterEach(() => {
    sqlite.close();
  });

  it('returns database metadata, migration status, member list, and row counts for all 11 allowlisted tables', () => {
    const owner = resolveOrProvisionMember(db, {
      externalIdentity: 'owner-sub',
      email: 'owner@example.com',
      displayName: 'Alice Owner',
    });
    const member = resolveOrProvisionMember(db, {
      externalIdentity: 'member-sub',
      email: 'member@example.com',
      displayName: 'Bob Member',
    });

    const ownerWs = createMemberWorkspace(db, owner.id);
    createAccount(ownerWs, {
      name: 'Checking',
      type: 'checking',
      openingBalanceCents: 100_000,
      openingBalanceDate: '2026-01-01',
    });

    const overview = getDatabaseOverview(db);

    expect(overview.databaseSizeBytes).toBeGreaterThan(0);
    expect(overview.journalMode).toBeTruthy();
    expect(overview.migrationsCount).toBeGreaterThan(0);
    expect(overview.latestMigration).not.toBeNull();
    expect(overview.migrations).toHaveLength(overview.migrationsCount);

    expect(overview.members).toEqual([
      { id: owner.id, displayName: 'Alice Owner', role: 'owner', isActive: true },
      { id: member.id, displayName: 'Bob Member', role: 'member', isActive: true },
    ]);

    expect(overview.tables.map((t) => t.name)).toEqual([...DATABASE_INSPECTOR_TABLES]);

    const countByTable = Object.fromEntries(overview.tables.map((t) => [t.name, t.rowCount]));
    expect(countByTable.members).toBe(2);
    expect(countByTable.accounts).toBe(1);
    expect(countByTable.settings).toBe(2);
    expect(countByTable.transactions).toBe(0);
  });

  it('rejects non-allowlisted tables and invalid sort columns with VALIDATION error', () => {
    const expectValidationError = (fn: () => unknown) => {
      try {
        fn();
        expect.unreachable('Expected DomainError(VALIDATION)');
      } catch (err) {
        expect(err).toBeInstanceOf(DomainError);
        expect((err as DomainError).code).toBe('VALIDATION');
      }
    };

    expectValidationError(() => queryInspectorTable(db, 'sqlite_master', {}));
    expectValidationError(() => queryInspectorTable(db, '__drizzle_migrations', {}));
    expectValidationError(() => queryInspectorTable(db, 'transactions; DROP TABLE members;', {}));
    expectValidationError(() =>
      queryInspectorTable(db, 'transactions', { sortBy: 'nonexistent_column' }),
    );
  });

  it('paginates, sorts, searches with escaped LIKE wildcards, and returns FK lookups', () => {
    const owner = resolveOrProvisionMember(db, {
      externalIdentity: 'owner-sub',
      email: 'owner@example.com',
      displayName: 'Alice Owner',
    });
    const ws = createMemberWorkspace(db, owner.id);
    const checking = createAccount(ws, {
      name: 'Main Checking',
      type: 'checking',
      openingBalanceCents: 0,
      openingBalanceDate: '2026-01-01',
    });
    const catEntries = [...ws.getCategoryNameMap().entries()];
    const [catId, catName] = catEntries[0]!;

    createTransaction(ws, {
      kind: 'standard',
      accountId: checking.id,
      date: '2026-01-10',
      payee: '100% Organic Market',
      notes: 'discount_code\\50',
      amountCents: -2500,
      categoryId: catId,
    });
    createTransaction(ws, {
      kind: 'standard',
      accountId: checking.id,
      date: '2026-01-12',
      payee: 'Coffee Roasters',
      notes: 'morning latte',
      amountCents: -600,
      categoryId: catId,
    });
    createTransaction(ws, {
      kind: 'standard',
      accountId: checking.id,
      date: '2026-01-15',
      payee: '1000 Books Store',
      notes: 'novel',
      amountCents: -1800,
      categoryId: catId,
    });

    // Pagination + explicit sort ascending by amount_cents
    const page1 = queryInspectorTable(db, 'transactions', {
      limit: 2,
      offset: 0,
      sortBy: 'amount_cents',
      sortDir: 'asc',
    });
    expect(page1.total).toBe(3);
    expect(page1.limit).toBe(2);
    expect(page1.offset).toBe(0);
    expect(page1.sortBy).toBe('amount_cents');
    expect(page1.sortDir).toBe('asc');
    expect(page1.rows.map((r) => r.payee)).toEqual(['100% Organic Market', '1000 Books Store']);
    expect(page1.lookups.members?.[owner.id]).toBe('Alice Owner');
    expect(page1.lookups.accounts?.[checking.id]).toBe('Main Checking');
    expect(page1.lookups.categories?.[catId]).toBe(catName);

    // Escaped LIKE search: '100%' must match only '100% Organic Market', not '1000 Books Store'
    const pctSearch = queryInspectorTable(db, 'transactions', { search: '100%' });
    expect(pctSearch.total).toBe(1);
    expect(pctSearch.rows[0]?.payee).toBe('100% Organic Market');

    // Escaped LIKE search for underscore and backslash in notes
    const specialSearch = queryInspectorTable(db, 'transactions', { search: 'discount_code\\50' });
    expect(specialSearch.total).toBe(1);
    expect(specialSearch.rows[0]?.payee).toBe('100% Organic Market');
  });

  it('filters by memberId consistently across transactions, transaction_splits, and members', () => {
    const owner = resolveOrProvisionMember(db, {
      externalIdentity: 'owner-sub',
      email: 'owner@example.com',
      displayName: 'Alice Owner',
    });
    const member = resolveOrProvisionMember(db, {
      externalIdentity: 'member-sub',
      email: 'member@example.com',
      displayName: 'Bob Member',
    });

    const ownerWs = createMemberWorkspace(db, owner.id);
    const ownerAcc = createAccount(ownerWs, {
      name: 'Alice Checking',
      type: 'checking',
      openingBalanceCents: 0,
      openingBalanceDate: '2026-01-01',
    });
    const [ownerCat1Id, ownerCat2Id] = [...ownerWs.getCategoryNameMap().keys()];
    createTransaction(ownerWs, {
      kind: 'standard',
      accountId: ownerAcc.id,
      date: '2026-01-20',
      payee: 'Alice Split Store',
      amountCents: -5000,
      splits: [
        { categoryId: ownerCat1Id!, amountCents: -3000, memo: 'part 1' },
        { categoryId: ownerCat2Id!, amountCents: -2000, memo: 'part 2' },
      ],
    });

    const memberWs = createMemberWorkspace(db, member.id);
    const memberAcc = createAccount(memberWs, {
      name: 'Bob Checking',
      type: 'checking',
      openingBalanceCents: 0,
      openingBalanceDate: '2026-01-01',
    });
    const [memberCat1Id, memberCat2Id] = [...memberWs.getCategoryNameMap().keys()];
    createTransaction(memberWs, {
      kind: 'standard',
      accountId: memberAcc.id,
      date: '2026-01-21',
      payee: 'Bob Split Store',
      amountCents: -4000,
      splits: [
        { categoryId: memberCat1Id!, amountCents: -2500, memo: 'bob 1' },
        { categoryId: memberCat2Id!, amountCents: -1500, memo: 'bob 2' },
      ],
    });

    // transactions filtered by member
    const bobTx = queryInspectorTable(db, 'transactions', { memberId: member.id });
    expect(bobTx.total).toBe(1);
    expect(bobTx.rows[0]?.payee).toBe('Bob Split Store');

    // transaction_splits filtered via transactions.member_id join
    const bobSplits = queryInspectorTable(db, 'transaction_splits', { memberId: member.id });
    expect(bobSplits.total).toBe(2);
    expect(bobSplits.rows.every((r) => String(r.memo).startsWith('bob '))).toBe(true);
    expect(bobSplits.lookups.transactions).toBeDefined();

    // members filtered by id
    const onlyOwner = queryInspectorTable(db, 'members', { memberId: owner.id });
    expect(onlyOwner.total).toBe(1);
    expect(onlyOwner.rows[0]?.display_name).toBe('Alice Owner');
  });

  it('stays in lockstep with migrated SQLite tables and columns (schema-drift guardrail)', () => {
    const sqliteTables = (
      sqlite
        .prepare(
          `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != '__drizzle_migrations' ORDER BY name ASC`,
        )
        .all() as Array<{ name: string }>
    ).map((r) => r.name);

    expect([...DATABASE_INSPECTOR_TABLES].sort()).toEqual(sqliteTables);

    for (const tableName of DATABASE_INSPECTOR_TABLES) {
      const pragmaCols = (
        sqlite.prepare(`PRAGMA table_info("${tableName}")`).all() as Array<{ name: string }>
      ).map((c) => c.name);
      const inspectorCols = queryInspectorTable(db, tableName, { limit: 1 }).columns.map(
        (c) => c.name,
      );
      expect([...inspectorCols].sort(), `column mismatch for table "${tableName}"`).toEqual(
        [...pragmaCols].sort(),
      );
    }
  });
});
