import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import { createDatabase, type AppDatabase } from '../db/index.js';
import {
  accounts,
  categories,
  categoryGroups,
  members,
  recurringItems,
  transactions,
} from '../db/schema.js';
import { createMemberWorkspace, type MemberWorkspace } from '../services/memberWorkspace.js';
import { expectDomainError } from './helpers/expectDomainError.js';
import { createRule } from '../services/ruleEngine.js';
import {
  commitImport,
  createImportProfile,
  deleteImportProfile,
  listImportProfiles,
  previewImport,
  updateImportProfile,
} from '../services/importService.js';

function insertMember(db: AppDatabase, id: string, role: 'owner' | 'member') {
  db.insert(members)
    .values({
      id,
      externalIdentity: `ext-${id}`,
      email: `${id}@example.com`,
      displayName: id,
      role,
      isActive: true,
      createdAt: '2026-01-01T00:00:00.000Z',
    })
    .run();
}

function seedMemberFixtures(ws: MemberWorkspace, prefix: string) {
  const checking = ws.insert(accounts, {
    id: `${prefix}-checking`,
    name: `${prefix} Checking`,
    type: 'checking',
    openingBalanceCents: 100000,
    openingBalanceDate: '2026-01-01',
    isArchived: false,
    createdAt: '2026-01-01T00:00:00.000Z',
  });
  const savings = ws.insert(accounts, {
    id: `${prefix}-savings`,
    name: `${prefix} Savings`,
    type: 'savings',
    openingBalanceCents: 50000,
    openingBalanceDate: '2026-01-01',
    isArchived: false,
    createdAt: '2026-01-01T00:00:00.000Z',
  });
  const expenseGroup = ws.insert(categoryGroups, {
    id: `${prefix}-grp-exp`,
    name: 'Spending',
    kind: 'expense',
    sortOrder: 0,
  });
  const dining = ws.insert(categories, {
    id: `${prefix}-cat-dining`,
    groupId: expenseGroup.id,
    name: 'Dining',
    icon: null,
    color: null,
    defaultMonthlyLimitCents: 30000,
    rolloverEnabled: false,
    rolloverStartMonth: null,
    isArchived: false,
    sortOrder: 0,
  });
  const utilities = ws.insert(categories, {
    id: `${prefix}-cat-utilities`,
    groupId: expenseGroup.id,
    name: 'Utilities',
    icon: null,
    color: null,
    defaultMonthlyLimitCents: 20000,
    rolloverEnabled: false,
    rolloverStartMonth: null,
    isArchived: false,
    sortOrder: 1,
  });

  return { checking, savings, dining, utilities };
}

describe('Statement Import module (importService)', () => {
  let sqlite: Database.Database;
  let db: AppDatabase;
  let wsA: MemberWorkspace;
  let wsB: MemberWorkspace;
  let fixturesA: ReturnType<typeof seedMemberFixtures>;
  let fixturesB: ReturnType<typeof seedMemberFixtures>;

  beforeEach(() => {
    const conn = createDatabase(':memory:');
    sqlite = conn.sqlite;
    db = conn.db;
    insertMember(db, 'member-a', 'owner');
    insertMember(db, 'member-b', 'member');
    wsA = createMemberWorkspace(db, 'member-a');
    wsB = createMemberWorkspace(db, 'member-b');
    fixturesA = seedMemberFixtures(wsA, 'a');
    fixturesB = seedMemberFixtures(wsB, 'b');
  });

  afterEach(() => {
    sqlite.close();
  });

  describe('Import profile CRUD', () => {
    it('creates, lists in alphabetical order, updates, and deletes profiles with Member isolation', () => {
      const chase = createImportProfile(wsA, {
        name: 'Chase Checking',
        accountId: fixturesA.checking.id,
        dateColumn: 'Posting Date',
        dateFormat: 'MM/DD/YYYY',
        payeeColumn: 'Description',
        amountColumn: 'Amount',
        inflowColumn: null,
        outflowColumn: null,
        invertSign: false,
        skipRows: 0,
      });

      const amex = createImportProfile(wsA, {
        name: 'Amex Export',
        accountId: null,
        dateColumn: 'Date',
        dateFormat: 'auto',
        payeeColumn: 'Merchant',
        amountColumn: null,
        inflowColumn: 'Credit',
        outflowColumn: 'Debit',
        invertSign: true,
        skipRows: 1,
      });

      createImportProfile(wsB, {
        name: 'Member B Bank',
        accountId: fixturesB.checking.id,
        dateColumn: 'Date',
        dateFormat: 'auto',
        payeeColumn: 'Payee',
        amountColumn: 'Amount',
        inflowColumn: null,
        outflowColumn: null,
        invertSign: false,
        skipRows: 0,
      });

      expect(chase.accountId).toBe(fixturesA.checking.id);
      expect(amex.accountId).toBeNull();
      expect(amex.invertSign).toBe(true);
      expect(amex.skipRows).toBe(1);

      const listedA = listImportProfiles(wsA);
      expect(listedA.map((p) => p.name)).toEqual(['Amex Export', 'Chase Checking']);
      expect(listImportProfiles(wsB).map((p) => p.name)).toEqual(['Member B Bank']);

      // Empty patch is a no-op returning existing profile
      const unchanged = updateImportProfile(wsA, chase.id, {});
      expect(unchanged).toEqual(chase);

      // Partial update preserves untouched fields
      const updated = updateImportProfile(wsA, chase.id, {
        name: 'Chase Primary',
        accountId: fixturesA.savings.id,
        skipRows: 2,
      });
      expect(updated.name).toBe('Chase Primary');
      expect(updated.accountId).toBe(fixturesA.savings.id);
      expect(updated.skipRows).toBe(2);
      expect(updated.dateColumn).toBe('Posting Date');
      expect(updated.dateFormat).toBe('MM/DD/YYYY');

      // Clearing accountId to null works
      const detached = updateImportProfile(wsA, chase.id, { accountId: null });
      expect(detached.accountId).toBeNull();

      // Cross-Member update and delete fail with NOT_FOUND
      expectDomainError(() => updateImportProfile(wsB, chase.id, { name: 'Hijack' }), 'NOT_FOUND');
      expectDomainError(() => deleteImportProfile(wsB, chase.id), 'NOT_FOUND');

      // Owner Member can delete
      expect(deleteImportProfile(wsA, chase.id)).toEqual({ deleted: true, id: chase.id });
      expect(listImportProfiles(wsA).map((p) => p.id)).toEqual([amex.id]);
      expectDomainError(() => deleteImportProfile(wsA, chase.id), 'NOT_FOUND');
    });

    it('rejects unknown or cross-Member accountId on profile create and update', () => {
      expectDomainError(
        () =>
          createImportProfile(wsA, {
            name: 'Invalid Account',
            accountId: 'nonexistent-account',
            dateColumn: 'Date',
            dateFormat: 'auto',
            payeeColumn: 'Payee',
            amountColumn: 'Amount',
            invertSign: false,
            skipRows: 0,
          }),
        'NOT_FOUND',
      );

      expectDomainError(
        () =>
          createImportProfile(wsA, {
            name: 'Cross-Member Account',
            accountId: fixturesB.checking.id,
            dateColumn: 'Date',
            dateFormat: 'auto',
            payeeColumn: 'Payee',
            amountColumn: 'Amount',
            invertSign: false,
            skipRows: 0,
          }),
        'NOT_FOUND',
      );

      const profile = createImportProfile(wsA, {
        name: 'Valid Profile',
        accountId: fixturesA.checking.id,
        dateColumn: 'Date',
        dateFormat: 'auto',
        payeeColumn: 'Payee',
        amountColumn: 'Amount',
        invertSign: false,
        skipRows: 0,
      });

      expectDomainError(
        () => updateImportProfile(wsA, profile.id, { accountId: fixturesB.checking.id }),
        'NOT_FOUND',
      );
      expectDomainError(
        () => updateImportProfile(wsA, 'missing-profile', { name: 'Nope' }),
        'NOT_FOUND',
      );
    });
  });

  describe('Ownership validation on preview and commit', () => {
    it('rejects unknown or cross-Member accountId on previewImport', () => {
      const csv = 'Date,Payee,Amount\n2026-03-01,Coffee,-5.00';

      expectDomainError(
        () =>
          previewImport(wsA, {
            accountId: 'nonexistent-account',
            fileName: 'bank.csv',
            content: csv,
          }),
        'NOT_FOUND',
      );

      expectDomainError(
        () =>
          previewImport(wsA, {
            accountId: fixturesB.checking.id,
            fileName: 'bank.csv',
            content: csv,
          }),
        'NOT_FOUND',
      );
    });

    it('rejects unknown or cross-Member Account, Category, and Recurring references on commitImport without writing rows', () => {
      const recurringB = wsB.insert(recurringItems, {
        id: 'b-rec-1',
        name: 'Member B Electric',
        payeePattern: 'Electric',
        accountId: fixturesB.checking.id,
        categoryId: fixturesB.utilities.id,
        amountCents: -8000,
        cadence: 'monthly',
        nextDueDate: '2026-03-10',
        isActive: true,
      });

      expectDomainError(
        () =>
          commitImport(wsA, {
            accountId: fixturesB.checking.id,
            rows: [{ date: '2026-03-01', payee: 'Coffee', amountCents: -500 }],
          }),
        'NOT_FOUND',
      );

      expectDomainError(
        () =>
          commitImport(wsA, {
            accountId: fixturesA.checking.id,
            rows: [
              { date: '2026-03-01', payee: 'Valid', amountCents: -500, categoryId: fixturesA.dining.id },
              { date: '2026-03-02', payee: 'Cross-Member Cat', amountCents: -700, categoryId: fixturesB.dining.id },
            ],
          }),
        'VALIDATION',
      );

      expectDomainError(
        () =>
          commitImport(wsA, {
            accountId: fixturesA.checking.id,
            rows: [
              { date: '2026-03-01', payee: 'Missing Cat', amountCents: -500, categoryId: 'missing-cat' },
            ],
          }),
        'VALIDATION',
      );

      expectDomainError(
        () =>
          commitImport(wsA, {
            accountId: fixturesA.checking.id,
            rows: [
              { date: '2026-03-01', payee: 'Cross-Member Rec', amountCents: -8000, recurringItemId: recurringB.id },
            ],
          }),
        'VALIDATION',
      );

      expect(wsA.findAll(transactions)).toHaveLength(0);
    });
  });

  describe('CSV and OFX preview parsing', () => {
    it('parses CSV with BOM, quoted fields, skipRows, split inflow/outflow, invertSign, and flexible dates', () => {
      const csv = [
        '\uFEFFAccount Summary: Checking',
        'Date,Description,Credit,Debit',
        '31/12/2026,"Blue Bottle, ""Downtown""",,5.50',
        '2026-02-31,Invalid Calendar Date,,10.00',
        '01/05/2026,Payroll Deposit,2500.00,',
      ].join('\n');

      const preview = previewImport(wsA, {
        accountId: fixturesA.checking.id,
        fileName: 'statement.csv',
        content: csv,
        mapping: {
          dateColumn: 'Date',
          dateFormat: 'auto',
          payeeColumn: 'Description',
          amountColumn: null,
          inflowColumn: 'Credit',
          outflowColumn: 'Debit',
          invertSign: false,
          skipRows: 1,
        },
      });

      expect(preview.fileType).toBe('csv');
      expect(preview.detectedHeaders).toEqual(['Date', 'Description', 'Credit', 'Debit']);
      expect(preview.parseErrors).toHaveLength(1);
      expect(preview.parseErrors[0]).toContain('Row 4');
      expect(preview.rows).toHaveLength(2);
      expect(preview.rows[0]).toMatchObject({
        date: '2026-12-31',
        payee: 'Blue Bottle, "Downtown"',
        amountCents: -550,
        isDuplicate: false,
      });
      expect(preview.rows[1]).toMatchObject({
        date: '2026-01-05',
        payee: 'Payroll Deposit',
        amountCents: 250000,
        isDuplicate: false,
      });

      // Explicit DD/MM/YYYY + invertSign
      const dmyCsv = 'Date,Merchant,Amount\n05/03/2026,Cafe,12.34';
      const dmyPreview = previewImport(wsA, {
        accountId: fixturesA.checking.id,
        fileName: 'eu.csv',
        content: dmyCsv,
        mapping: {
          dateColumn: 'Date',
          dateFormat: 'DD/MM/YYYY',
          payeeColumn: 'Merchant',
          amountColumn: 'Amount',
          invertSign: true,
          skipRows: 0,
        },
      });
      expect(dmyPreview.rows).toHaveLength(1);
      expect(dmyPreview.rows[0]).toMatchObject({
        date: '2026-03-05',
        payee: 'Cafe',
        amountCents: -1234,
      });
    });

    it('parses OFX/QFX statements including FITID, + amounts, and NAME/MEMO notes', () => {
      const ofx = [
        '<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST>',
        '<STMTTRN>',
        '<DTPOSTED>20260410120000',
        '<TRNAMT>-42.50',
        '<FITID>FIT-1001',
        '<NAME>Corner Market',
        '<MEMO>Weekly groceries',
        '</STMTTRN>',
        '<STMTTRN>',
        '<DTPOSTED>20260411',
        '<TRNAMT>+150.00',
        '<FITID>FIT-1002',
        '<NAME>Refund',
        '</STMTTRN>',
        '<STMTTRN>',
        '<DTPOSTED>20260231',
        '<TRNAMT>-10.00',
        '<FITID>FIT-BAD',
        '<NAME>Bad Date',
        '</STMTTRN>',
        '</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>',
      ].join('\n');

      const preview = previewImport(wsA, {
        accountId: fixturesA.checking.id,
        fileName: 'bank.qfx',
        content: ofx,
      });

      expect(preview.fileType).toBe('ofx');
      expect(preview.parseErrors).toHaveLength(1);
      expect(preview.rows).toHaveLength(2);
      expect(preview.rows[0]).toMatchObject({
        date: '2026-04-10',
        payee: 'Corner Market',
        notes: 'Weekly groceries',
        amountCents: -4250,
        externalId: 'FIT-1001',
      });
      expect(preview.rows[1]).toMatchObject({
        date: '2026-04-11',
        payee: 'Refund',
        notes: null,
        amountCents: 15000,
        externalId: 'FIT-1002',
      });
    });
  });

  describe('Deduplication', () => {
    it('keeps the stored SHA-256 importHash format stable for first and repeated occurrences', () => {
      const preview = previewImport(wsA, {
        accountId: fixturesA.checking.id,
        fileName: 'pinned.csv',
        content: [
          'Date,Description,Amount',
          '2026-05-02,Local Bakery,-12.00',
          '2026-05-02,  LOCAL   bakery ,-12.00',
        ].join('\n'),
      });

      // Captured before Statement Import moved to @budgetapp/shared. Stored rows depend on these values.
      expect(preview.rows.map((r) => r.importHash)).toEqual([
        '4ac3391c6a911f7c753cebe6b7c9b0ce34f44da645ad2b53c34b1501f1e72c5d',
        '72c2c91d6acd565986b41a1aa540fa040e9736f0c1834d2c8e4a112a4862c83d',
      ]);

      // Rows committed without a hash store the first-occurrence value
      commitImport(wsA, {
        accountId: fixturesA.checking.id,
        rows: [{ date: '2026-05-02', payee: 'Local Bakery', amountCents: -1200 }],
      });
      expect(wsA.findAll(transactions).map((t) => t.importHash)).toEqual([
        '4ac3391c6a911f7c753cebe6b7c9b0ce34f44da645ad2b53c34b1501f1e72c5d',
      ]);
    });

    it('detects intra-file, same-day occurrence, existing-ledger, and rule-renamed duplicates while isolating Accounts and Members', () => {
      createRule(wsA, {
        matchField: 'payee',
        matchType: 'contains',
        pattern: 'BLUE BOTTLE',
        assignCategoryId: fixturesA.dining.id,
        renamePayee: 'Blue Bottle Coffee',
        priority: 1,
        isActive: true,
      });

      // Seed existing ledger transaction with the normalized/renamed payee
      wsA.insert(transactions, {
        id: 'existing-tx-1',
        accountId: fixturesA.checking.id,
        date: '2026-05-01',
        payee: 'Blue Bottle Coffee',
        notes: null,
        amountCents: -550,
        categoryId: fixturesA.dining.id,
        isTransfer: false,
        transferPeerId: null,
        recurringItemId: null,
        importHash: null,
        externalId: null,
        createdAt: '2026-05-01T00:00:00.000Z',
        updatedAt: '2026-05-01T00:00:00.000Z',
      });

      // Same transaction in Member B's account should never affect Member A
      wsB.insert(transactions, {
        id: 'member-b-tx',
        accountId: fixturesB.checking.id,
        date: '2026-05-02',
        payee: 'Local Bakery',
        notes: null,
        amountCents: -1200,
        categoryId: fixturesB.dining.id,
        isTransfer: false,
        transferPeerId: null,
        recurringItemId: null,
        importHash: null,
        externalId: null,
        createdAt: '2026-05-02T00:00:00.000Z',
        updatedAt: '2026-05-02T00:00:00.000Z',
      });

      const csv = [
        'Date,Description,Amount',
        // Matches existing ledger via rule-renamed payee ("BLUE BOTTLE #42" -> "Blue Bottle Coffee")
        '2026-05-01,  BLUE BOTTLE #42 ,-5.50',
        // Two identical same-day rows (not in ledger yet)
        '2026-05-02,Local Bakery,-12.00',
        '2026-05-02,  local   bakery ,-12.00',
      ].join('\n');

      const preview = previewImport(wsA, {
        accountId: fixturesA.checking.id,
        fileName: 'may.csv',
        content: csv,
      });

      expect(preview.rows).toHaveLength(3);
      expect(preview.rows[0]).toMatchObject({
        originalPayee: 'BLUE BOTTLE #42',
        payee: 'Blue Bottle Coffee',
        categoryId: fixturesA.dining.id,
        isDuplicate: true,
        duplicateReason: 'Matches existing transaction',
      });
      expect(preview.rows[1]).toMatchObject({
        payee: 'Local Bakery',
        isDuplicate: false,
        duplicateReason: null,
      });
      expect(preview.rows[2]).toMatchObject({
        payee: 'local   bakery',
        isDuplicate: true,
        duplicateReason: 'Possible duplicate row in file',
      });
      // Distinct occurrence hashes for same-day rows
      expect(preview.rows[1].importHash).not.toBe(preview.rows[2].importHash);

      // Commit both same-day Bakery rows, then re-preview: both must now match existing
      commitImport(wsA, {
        accountId: fixturesA.checking.id,
        rows: [preview.rows[1], preview.rows[2]].map((r) => ({
          date: r.date,
          payee: r.payee,
          notes: r.notes,
          amountCents: r.amountCents,
          categoryId: r.categoryId,
          importHash: r.importHash,
          externalId: r.externalId,
        })),
      });

      const rePreview = previewImport(wsA, {
        accountId: fixturesA.checking.id,
        fileName: 'may.csv',
        content: csv,
      });
      expect(rePreview.rows[1].isDuplicate).toBe(true);
      expect(rePreview.rows[1].duplicateReason).toBe('Matches existing transaction');
      expect(rePreview.rows[2].isDuplicate).toBe(true);
      expect(rePreview.rows[2].duplicateReason).toBe('Matches existing transaction');

      // Different Account in same Member is not a duplicate
      const savingsPreview = previewImport(wsA, {
        accountId: fixturesA.savings.id,
        fileName: 'may.csv',
        content: 'Date,Description,Amount\n2026-05-02,Local Bakery,-12.00',
      });
      expect(savingsPreview.rows[0].isDuplicate).toBe(false);
    });

    it('detects OFX FITID duplicates both in-file and against existing ledger', () => {
      wsA.insert(transactions, {
        id: 'ofx-existing',
        accountId: fixturesA.checking.id,
        date: '2026-06-01',
        payee: 'Old Payee',
        notes: null,
        amountCents: -2500,
        categoryId: null,
        isTransfer: false,
        transferPeerId: null,
        recurringItemId: null,
        importHash: null,
        externalId: 'FIT-EXISTING',
        createdAt: '2026-06-01T00:00:00.000Z',
        updatedAt: '2026-06-01T00:00:00.000Z',
      });

      const ofx = [
        '<OFX><BANKTRANLIST>',
        '<STMTTRN><DTPOSTED>20260601<TRNAMT>-25.00<FITID>FIT-EXISTING<NAME>Renamed</STMTTRN>',
        '<STMTTRN><DTPOSTED>20260602<TRNAMT>-10.00<FITID>FIT-NEW<NAME>Shop</STMTTRN>',
        '<STMTTRN><DTPOSTED>20260602<TRNAMT>-10.00<FITID>FIT-NEW<NAME>Shop</STMTTRN>',
        '</BANKTRANLIST></OFX>',
      ].join('\n');

      const preview = previewImport(wsA, {
        accountId: fixturesA.checking.id,
        fileName: 'june.ofx',
        content: ofx,
      });

      expect(preview.rows[0].isDuplicate).toBe(true);
      expect(preview.rows[0].duplicateReason).toBe('Already imported (OFX ID match)');
      expect(preview.rows[1].isDuplicate).toBe(false);
      expect(preview.rows[2].isDuplicate).toBe(true);
      expect(preview.rows[2].duplicateReason).toBe('Duplicate OFX ID in file');
    });
  });

  describe('Rule application, recurring matching, and atomic commit', () => {
    it("previews with only the Member's own active rules and recurring items", () => {
      const addRule = (
        ws: MemberWorkspace,
        input: { pattern: string; assignCategoryId: string; priority: number; isActive: boolean },
      ) => createRule(ws, { matchField: 'payee', matchType: 'contains', renamePayee: null, ...input });
      const addRecurring = (
        ws: MemberWorkspace,
        input: { id: string; accountId: string; categoryId: string; payeePattern: string; isActive: boolean },
      ) =>
        ws.insert(recurringItems, {
          name: input.id,
          amountCents: -1000,
          cadence: 'monthly',
          nextDueDate: '2026-03-15',
          ...input,
        });

      addRule(wsB, { pattern: 'gym', assignCategoryId: fixturesB.dining.id, priority: 0, isActive: true });
      addRule(wsA, { pattern: 'gym', assignCategoryId: fixturesA.dining.id, priority: 1, isActive: false });
      const active = addRule(wsA, {
        pattern: 'city gym',
        assignCategoryId: fixturesA.utilities.id,
        priority: 2,
        isActive: true,
      });
      addRecurring(wsB, {
        id: 'b-stream',
        accountId: fixturesB.checking.id,
        categoryId: fixturesB.utilities.id,
        payeePattern: 'stream',
        isActive: true,
      });
      addRecurring(wsA, {
        id: 'a-paused',
        accountId: fixturesA.checking.id,
        categoryId: fixturesA.utilities.id,
        payeePattern: 'stream',
        isActive: false,
      });
      addRecurring(wsA, {
        id: 'a-power',
        accountId: fixturesA.checking.id,
        categoryId: fixturesA.utilities.id,
        payeePattern: 'power',
        isActive: true,
      });

      const { rows } = previewImport(wsA, {
        accountId: fixturesA.checking.id,
        fileName: 'march.csv',
        content: [
          'Date,Description,Amount',
          '2026-03-15,CITY GYM,-10.00',
          '2026-03-15,STREAM TV,-10.00',
          '2026-03-15,POWER CO,-10.00',
        ].join('\n'),
      });

      expect(rows.map((r) => [r.matchedRuleId, r.matchedRecurringId, r.categoryId])).toEqual([
        [active.id, null, fixturesA.utilities.id],
        [null, null, null],
        [null, 'a-power', fixturesA.utilities.id],
      ]);
    });

    it('applies categorization rules, matches recurring items, and advances recurring nextDueDate chronologically on commit', () => {
      const rule = createRule(wsA, {
        matchField: 'payee',
        matchType: 'starts_with',
        pattern: 'CITY POWER',
        assignCategoryId: null,
        renamePayee: 'City Power Electric',
        priority: 1,
        isActive: true,
      });

      const recurring = wsA.insert(recurringItems, {
        id: 'a-rec-power',
        name: 'Electric Bill',
        payeePattern: 'City Power Electric',
        accountId: fixturesA.checking.id,
        categoryId: fixturesA.utilities.id,
        amountCents: -9500,
        cadence: 'monthly',
        nextDueDate: '2026-03-15',
        isActive: true,
      });

      // Reverse-chronological statement containing March and April bills
      const csv = [
        'Date,Description,Amount',
        '2026-04-15,CITY POWER #998,-95.00',
        '2026-03-15,CITY POWER #997,-95.00',
      ].join('\n');

      const preview = previewImport(wsA, {
        accountId: fixturesA.checking.id,
        fileName: 'bills.csv',
        content: csv,
      });

      expect(preview.rows).toHaveLength(2);
      // March row matches recurring item via rule-renamed payee and inherits recurring category
      const marchRow = preview.rows.find((r) => r.date === '2026-03-15')!;
      const aprilRow = preview.rows.find((r) => r.date === '2026-04-15')!;
      expect(marchRow.matchedRuleId).toBe(rule.id);
      expect(marchRow.payee).toBe('City Power Electric');
      expect(marchRow.matchedRecurringId).toBe(recurring.id);
      expect(marchRow.categoryId).toBe(fixturesA.utilities.id);
      expect(marchRow.categoryName).toBe('Utilities');

      // Commit in reverse-chronological order with both rows linked to the recurring item
      const result = commitImport(wsA, {
        accountId: fixturesA.checking.id,
        rows: [
          {
            date: aprilRow.date,
            payee: aprilRow.payee,
            amountCents: aprilRow.amountCents,
            categoryId: fixturesA.utilities.id,
            recurringItemId: recurring.id,
          },
          {
            date: marchRow.date,
            payee: marchRow.payee,
            amountCents: marchRow.amountCents,
            categoryId: marchRow.categoryId,
            recurringItemId: recurring.id,
            importHash: marchRow.importHash,
          },
        ],
      });

      expect(result).toEqual({ importedCount: 2 });

      const committed = wsA.findAll(transactions);
      expect(committed).toHaveLength(2);
      expect(committed.every((t) => Boolean(t.importHash))).toBe(true);

      // nextDueDate advanced from 2026-03-15 -> 2026-04-15 -> 2026-05-15
      const updatedRecurring = wsA.findById(recurringItems, recurring.id)!;
      expect(updatedRecurring.nextDueDate).toBe('2026-05-15');
    });
  });
});
