import { describe, expect, it } from 'vitest';
import {
  serializeTransactionsCsv,
  type AccountWithBalance,
  type ImportPreviewResponse,
  type ImportProfileDetail,
  type MonthlyBudgetResponse,
  type OverviewResponse,
  type RecurringItemDetail,
  type TransactionDetail,
  type TrendsResponse,
} from '@budgetapp/shared';
import { createDemoEngine } from '../engine';
import { DEMO_STORAGE_KEY } from '../store';
import type { StorageLike } from '../types';

interface TransactionsPageResult {
  transactions: TransactionDetail[];
  total: number;
}

function createMemoryStorage(): StorageLike {
  const data = new Map<string, string>();
  return {
    getItem: (key) => (data.has(key) ? data.get(key)! : null),
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
}

function createTestEngine(storage = createMemoryStorage()) {
  return {
    storage,
    engine: createDemoEngine({
      storage,
      now: () => new Date(2026, 1, 15), // 2026-02-15
    }),
  };
}

describe('demo Imports: Import Profiles CRUD', () => {
  it('lists seeded profiles alphabetically, creates, updates, deletes, validates account references, and persists in storage', async () => {
    const { storage, engine } = createTestEngine();

    // Seed includes Primary Checking CSV
    const initial = await engine.request<ImportProfileDetail[]>('/import-profiles');
    expect(initial.length).toBeGreaterThanOrEqual(1);
    expect(initial.some((p) => p.id === 'imp-checking-csv')).toBe(true);

    // Validation error on empty name
    await expect(
      engine.request('/import-profiles', {
        method: 'POST',
        body: JSON.stringify({
          name: '   ',
          dateColumn: 'Date',
          payeeColumn: 'Payee',
          amountColumn: 'Amount',
        }),
      }),
    ).rejects.toMatchObject({ status: 400 });

    // Unknown accountId returns 404
    await expect(
      engine.request('/import-profiles', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Bad Account Profile',
          accountId: 'acc-does-not-exist',
          dateColumn: 'Date',
          payeeColumn: 'Payee',
          amountColumn: 'Amount',
        }),
      }),
    ).rejects.toMatchObject({ status: 404 });

    // Create a new profile that sorts before Primary Checking CSV
    const created = await engine.request<ImportProfileDetail>('/import-profiles', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Amex Split Columns',
        accountId: 'acc-credit',
        dateColumn: 'Date',
        dateFormat: 'MM/DD/YYYY',
        payeeColumn: 'Merchant',
        amountColumn: null,
        inflowColumn: 'Credit',
        outflowColumn: 'Debit',
        invertSign: true,
        skipRows: 1,
      }),
    });
    expect(created.id).toBeTruthy();
    expect(created.name).toBe('Amex Split Columns');
    expect(created.accountId).toBe('acc-credit');
    expect(created.inflowColumn).toBe('Credit');
    expect(created.outflowColumn).toBe('Debit');
    expect(created.invertSign).toBe(true);
    expect(created.skipRows).toBe(1);

    // Alphabetical ordering
    const afterCreate = await engine.request<ImportProfileDetail[]>('/import-profiles');
    expect(afterCreate.map((p) => p.name)).toEqual([
      'Amex Split Columns',
      'Primary Checking CSV',
    ]);

    // Persisted across engine reload with same storage
    const reloaded = createDemoEngine({
      storage,
      now: () => new Date(2026, 1, 15),
    });
    const persisted = await reloaded.request<ImportProfileDetail[]>('/import-profiles');
    expect(persisted.some((p) => p.id === created.id && p.name === 'Amex Split Columns')).toBe(true);

    // Update merges only the provided fields; an empty patch is a no-op
    const patchProfile = (id: string, body: unknown) =>
      engine.request<ImportProfileDetail>(`/import-profiles/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
    const renamed = await patchProfile(created.id, { name: 'Amex', accountId: null });
    expect(renamed).toEqual({ ...created, name: 'Amex', accountId: null });
    expect(await patchProfile(created.id, {})).toEqual(renamed);
    await expect(
      patchProfile(created.id, { accountId: 'acc-does-not-exist' }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(patchProfile('imp-missing', { name: 'X' })).rejects.toMatchObject({ status: 404 });

    // Delete profile
    const deleted = await engine.request<{ deleted: true; id: string }>(
      `/import-profiles/${created.id}`,
      { method: 'DELETE' },
    );
    expect(deleted).toEqual({ deleted: true, id: created.id });

    // Deleting missing profile returns 404
    await expect(
      engine.request(`/import-profiles/${created.id}`, { method: 'DELETE' }),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe('demo Imports: CSV preview, dry-run, dedup, rule & recurring matching', () => {
  it('parses CSV with BOM & quoted fields, auto-detects columns, reports parse errors, and is strictly dry-run', async () => {
    const { storage, engine } = createTestEngine();

    // Prime store and capture exact persisted state snapshot before preview
    const beforeTx = await engine.request<TransactionsPageResult>('/transactions?limit=500');
    const storageBefore = storage.getItem(DEMO_STORAGE_KEY);

    const csv = [
      '\uFEFFTransaction Date,Description,Amount',
      '2026-02-20,"Corner Bakery, Inc.",-18.75',
      '2026-02-21,Direct Deposit Refund,45.00',
      'not-a-date,Broken Row,-10.00',
    ].join('\n');

    const preview = await engine.request<ImportPreviewResponse>('/imports/preview', {
      method: 'POST',
      body: JSON.stringify({
        accountId: 'acc-checking',
        fileName: 'statement.csv',
        content: csv,
      }),
    });

    expect(preview.fileType).toBe('csv');
    expect(preview.detectedHeaders).toEqual(['Transaction Date', 'Description', 'Amount']);
    expect(preview.suggestedMapping).toMatchObject({
      dateColumn: 'Transaction Date',
      payeeColumn: 'Description',
      amountColumn: 'Amount',
      inflowColumn: null,
      outflowColumn: null,
      invertSign: false,
      skipRows: 0,
    });
    expect(preview.parseErrors).toHaveLength(1);
    expect(preview.rows).toHaveLength(2);
    expect(preview.rows[0]).toMatchObject({
      date: '2026-02-20',
      payee: 'Corner Bakery, Inc.',
      amountCents: -1875,
      isDuplicate: false,
    });
    expect(preview.rows[1]).toMatchObject({
      date: '2026-02-21',
      payee: 'Direct Deposit Refund',
      amountCents: 4500,
      isDuplicate: false,
    });

    // Strict dry-run: persisted storage and ledger are completely unchanged
    expect(storage.getItem(DEMO_STORAGE_KEY)).toBe(storageBefore);
    const afterTx = await engine.request<TransactionsPageResult>('/transactions?limit=500');
    expect(afterTx.total).toBe(beforeTx.total);
  });

  it('supports explicit mapping with skipRows, DD/MM/YYYY dates, split inflow/outflow columns, and invertSign', async () => {
    const { engine } = createTestEngine();

    const csv = [
      'Account Statement Export',
      'Posted,Merchant,Credit,Debit',
      '22/02/2026,Bookshop,,24.50',
      '23/02/2026,Rebate,10.00,',
    ].join('\n');

    const preview = await engine.request<ImportPreviewResponse>('/imports/preview', {
      method: 'POST',
      body: JSON.stringify({
        accountId: 'acc-checking',
        fileName: 'bank.csv',
        content: csv,
        mapping: {
          dateColumn: 'Posted',
          dateFormat: 'DD/MM/YYYY',
          payeeColumn: 'Merchant',
          amountColumn: null,
          inflowColumn: 'Credit',
          outflowColumn: 'Debit',
          invertSign: false,
          skipRows: 1,
        },
      }),
    });

    expect(preview.rows).toHaveLength(2);
    expect(preview.rows[0]).toMatchObject({ date: '2026-02-22', payee: 'Bookshop', amountCents: -2450 });
    expect(preview.rows[1]).toMatchObject({ date: '2026-02-23', payee: 'Rebate', amountCents: 1000 });

    // invertSign flips positive bank charges into negative expenses
    const inverted = await engine.request<ImportPreviewResponse>('/imports/preview', {
      method: 'POST',
      body: JSON.stringify({
        accountId: 'acc-credit',
        fileName: 'card.csv',
        content: 'Date,Payee,Amount\n2026-02-22,Hardware Store,32.00',
        mapping: {
          dateColumn: 'Date',
          dateFormat: 'auto',
          payeeColumn: 'Payee',
          amountColumn: 'Amount',
          inflowColumn: null,
          outflowColumn: null,
          invertSign: true,
          skipRows: 0,
        },
      }),
    });
    expect(inverted.rows[0].amountCents).toBe(-3200);
  });

  it('reads compact YYYYMMDD dates, as the server does', async () => {
    const { engine } = createTestEngine();
    const preview = await engine.request<ImportPreviewResponse>('/imports/preview', {
      method: 'POST',
      body: JSON.stringify({
        accountId: 'acc-credit',
        fileName: 'compact.csv',
        content: 'Date,Description,Amount\n20260222,Corner Deli,-14.25',
      }),
    });
    expect(preview.parseErrors).toEqual([]);
    expect(preview.rows[0].date).toBe('2026-02-22');
  });

  it('applies active categorization rules in priority order and matches recurring reminders by Account and date proximity', async () => {
    const { engine } = createTestEngine();

    // Add a higher-priority (lower number) rule and an inactive rule for the same payee
    await engine.request('/rules', {
      method: 'POST',
      body: JSON.stringify({
        matchField: 'payee',
        matchType: 'contains',
        pattern: 'blue bottle',
        assignCategoryId: 'cat-dining',
        renamePayee: 'Inactive Override',
        priority: 1,
        isActive: false,
      }),
    });
    const highPriority = await engine.request<{ id: string }>('/rules', {
      method: 'POST',
      body: JSON.stringify({
        matchField: 'payee',
        matchType: 'contains',
        pattern: 'special roast',
        assignCategoryId: 'cat-coffee',
        renamePayee: 'Special Roast Cafe',
        priority: 5,
        isActive: true,
      }),
    });

    // Seed has rec-internet: Sonic Fiber Internet, payeePattern='sonic fiber', acc-credit, -7500, nextDueDate=2026-02-18
    const csv = [
      'Date,Description,Amount',
      '2026-02-20,SPECIAL ROAST #9,-7.50',
      '2026-02-20,BLUE BOTTLE CAFE #2,-12.00',
      '2026-02-17,SONIC FIBER AUTOPAY,-75.00',
      '2026-02-01,SONIC FIBER AUTOPAY,-75.00', // 17 days away -> outside 10-day monthly window
    ].join('\n');

    const creditPreview = await engine.request<ImportPreviewResponse>('/imports/preview', {
      method: 'POST',
      body: JSON.stringify({
        accountId: 'acc-credit',
        fileName: 'credit.csv',
        content: csv,
      }),
    });

    expect(creditPreview.rows[0]).toMatchObject({
      originalPayee: 'SPECIAL ROAST #9',
      payee: 'Special Roast Cafe',
      categoryId: 'cat-coffee',
      matchedRuleId: highPriority.id,
    });
    // Inactive priority-1 rule skipped; seeded rule-coffee (priority 20) wins
    expect(creditPreview.rows[1]).toMatchObject({
      payee: 'Blue Bottle Coffee',
      categoryId: 'cat-coffee',
      matchedRuleId: 'rule-coffee',
    });
    // Recurring match on acc-credit within window
    expect(creditPreview.rows[2]).toMatchObject({
      matchedRecurringId: 'rec-internet',
      matchedRecurringName: 'Sonic Fiber Internet',
      categoryId: 'cat-internet',
    });
    // Outside date proximity window -> no recurring match
    expect(creditPreview.rows[3].matchedRecurringId).toBeNull();

    // Wrong Account (acc-checking instead of acc-credit) -> no recurring match
    const wrongAccountPreview = await engine.request<ImportPreviewResponse>('/imports/preview', {
      method: 'POST',
      body: JSON.stringify({
        accountId: 'acc-checking',
        fileName: 'checking.csv',
        content: 'Date,Description,Amount\n2026-02-17,SONIC FIBER AUTOPAY,-75.00',
      }),
    });
    expect(wrongAccountPreview.rows[0].matchedRecurringId).toBeNull();
  });

  it('detects duplicates via raw payee hash, rule-renamed payee hash, same-day occurrence index, and externalId', async () => {
    const { engine } = createTestEngine();

    // Find a seeded Trader Joe's transaction in acc-credit (renamed by rule-tjs from raw bank description)
    const txRes = await engine.request<TransactionsPageResult>(
      '/transactions?accountId=acc-credit&month=2026-02&limit=100',
    );
    const seededTjs = txRes.transactions.find((t) => t.payee === "Trader Joe's");
    expect(seededTjs).toBeDefined();

    const tjsAmountDollars = (seededTjs!.amountCents / 100).toFixed(2);
    const csv = [
      'Date,Description,Amount',
      // 1) Raw bank description renamed by rule-tjs -> matches seeded "Trader Joe's"
      `${seededTjs!.date},TRADER JOE'S #142 SAN FRANCISCO,${tjsAmountDollars}`,
      // 2) Exact raw payee match on seeded uncategorized tx (Powell Street Bookstore, 2026-02-10, -3840)
      '2026-02-10,Powell Street Bookstore,-38.40',
      // 3) Same-day occurrence index: two identical new rows on same date/amount/payee
      '2026-02-22,Corner Deli,-14.25',
      '2026-02-22,Corner Deli,-14.25',
    ].join('\n');

    const preview = await engine.request<ImportPreviewResponse>('/imports/preview', {
      method: 'POST',
      body: JSON.stringify({
        accountId: 'acc-credit',
        fileName: 'dup-check.csv',
        content: csv,
      }),
    });

    expect(preview.rows[0].payee).toBe("Trader Joe's");
    expect(preview.rows[0].isDuplicate).toBe(true);
    expect(preview.rows[0].duplicateReason).toBe('Matches existing transaction');

    expect(preview.rows[1].isDuplicate).toBe(true);
    expect(preview.rows[1].duplicateReason).toBe('Matches existing transaction');

    // First occurrence of Corner Deli is new; second same-day occurrence is flagged
    expect(preview.rows[2].isDuplicate).toBe(false);
    expect(preview.rows[3].isDuplicate).toBe(true);
    expect(preview.rows[3].duplicateReason).toBe('Possible duplicate row in file');
    expect(preview.rows[2].importHash).not.toBe(preview.rows[3].importHash);

    // externalId duplicate detection (in-file duplicate External ID via CSV column)
    const extIdCsv = [
      'Date,Description,Amount,External ID',
      '2026-02-22,City Parking,-19.50,EXT-101',
      '2026-02-22,City Parking,-19.50,EXT-101',
    ].join('\n');
    const extIdPreview = await engine.request<ImportPreviewResponse>('/imports/preview', {
      method: 'POST',
      body: JSON.stringify({
        accountId: 'acc-credit',
        fileName: 'ext-id.csv',
        content: extIdCsv,
      }),
    });
    expect(extIdPreview.fileType).toBe('csv');
    expect(extIdPreview.rows[0].isDuplicate).toBe(false);
    expect(extIdPreview.rows[0].externalId).toBe('EXT-101');
    expect(extIdPreview.rows[1].isDuplicate).toBe(true);
    expect(extIdPreview.rows[1].duplicateReason).toBe('Duplicate external ID in file');
  });

  it('keeps the saved importHash format stable for first and repeated occurrences', async () => {
    const { engine } = createTestEngine();
    const preview = await engine.request<ImportPreviewResponse>('/imports/preview', {
      method: 'POST',
      body: JSON.stringify({
        accountId: 'acc-credit',
        fileName: 'pinned.csv',
        content: [
          'Date,Description,Amount',
          '2026-02-22,Corner Deli,-14.25',
          '2026-02-22,  CORNER   deli ,-14.25',
        ].join('\n'),
      }),
    });

    // Captured before Statement Import moved to @budgetapp/shared. Visitors may have saved state.
    expect(preview.rows.map((r) => r.importHash)).toEqual([
        'ad9fbb9e377290c8',
        '7f839537b6329a2d',
      ]);
  });

  it('rejects OFX/QFX files with 400 in demo mode', async () => {
    const { engine } = createTestEngine();

    const ofx = `
      <OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST>
        <STMTTRN><DTPOSTED>20260222<TRNAMT>-19.50<FITID>EXT-101<NAME>City Parking</STMTTRN>
      </BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>
    `;

    await expect(
      engine.request('/imports/preview', {
        method: 'POST',
        body: JSON.stringify({
          accountId: 'acc-credit',
          fileName: 'statement.ofx',
          content: ofx,
        }),
      }),
    ).rejects.toMatchObject({ status: 400 });

    await expect(
      engine.request('/imports/preview', {
        method: 'POST',
        body: JSON.stringify({
          accountId: 'acc-credit',
          fileName: 'statement.qfx',
          content: 'Date,Description,Amount\n2026-02-22,Test,-10.00',
        }),
      }),
    ).rejects.toMatchObject({ status: 400 });
  });
});

describe('demo Imports: atomic commit & cross-view reconciliation', () => {
  it('commits atomically, updates Account balances, Overview, Budget, Trends, advances recurring due date, and flags re-imports as duplicates', async () => {
    const { storage, engine } = createTestEngine();

    const beforeAccounts = await engine.request<AccountWithBalance[]>('/accounts');
    const creditBefore = beforeAccounts.find((a) => a.id === 'acc-credit')!;
    const overviewBefore = await engine.request<OverviewResponse>('/reports/overview?month=2026-02');
    const budgetBefore = await engine.request<MonthlyBudgetResponse>('/budgets/2026-02');
    const trendsBefore = await engine.request<TrendsResponse>('/reports/trends?months=6');

    const storageBeforeInvalid = storage.getItem(DEMO_STORAGE_KEY);

    // Atomic validation failure: bad categoryId rejects the entire batch with 400 and writes nothing
    await expect(
      engine.request('/imports/commit', {
        method: 'POST',
        body: JSON.stringify({
          accountId: 'acc-credit',
          rows: [
            { date: '2026-02-20', payee: 'Valid Row', amountCents: -1000, categoryId: 'cat-dining' },
            { date: '2026-02-21', payee: 'Invalid Cat', amountCents: -2000, categoryId: 'cat-missing' },
          ],
        }),
      }),
    ).rejects.toMatchObject({ status: 400 });
    expect(storage.getItem(DEMO_STORAGE_KEY)).toBe(storageBeforeInvalid);

    // Atomic validation failure: unknown recurringItemId rejects with 400
    await expect(
      engine.request('/imports/commit', {
        method: 'POST',
        body: JSON.stringify({
          accountId: 'acc-credit',
          rows: [
            {
              date: '2026-02-18',
              payee: 'Sonic Fiber Internet',
              amountCents: -7500,
              categoryId: 'cat-internet',
              recurringItemId: 'rec-does-not-exist',
            },
          ],
        }),
      }),
    ).rejects.toMatchObject({ status: 400 });
    expect(storage.getItem(DEMO_STORAGE_KEY)).toBe(storageBeforeInvalid);

    // Commit two expenses (one linked to recurring rec-internet) + one externalId row
    const commitRes = await engine.request<{ importedCount: number }>('/imports/commit', {
      method: 'POST',
      body: JSON.stringify({
        accountId: 'acc-credit',
        rows: [
          {
            date: '2026-02-18',
            payee: 'Sonic Fiber Internet',
            amountCents: -7500,
            categoryId: 'cat-internet',
            recurringItemId: 'rec-internet',
          },
          {
            date: '2026-02-22',
            payee: 'City Parking Garage',
            amountCents: -2500,
            categoryId: 'cat-transit',
            externalId: 'EXT-999',
          },
        ],
      }),
    });
    expect(commitRes).toEqual({ importedCount: 2 });

    // Account balance decreased by 10000 cents (-$100.00)
    const afterAccounts = await engine.request<AccountWithBalance[]>('/accounts');
    const creditAfter = afterAccounts.find((a) => a.id === 'acc-credit')!;
    expect(creditAfter.balanceCents).toBe(creditBefore.balanceCents - 10000);

    // Overview spent increased by 10000 cents
    const overviewAfter = await engine.request<OverviewResponse>('/reports/overview?month=2026-02');
    expect(overviewAfter.summary.spentCents).toBe(overviewBefore.summary.spentCents + 10000);

    // Budget spent increased by 10000 cents
    const budgetAfter = await engine.request<MonthlyBudgetResponse>('/budgets/2026-02');
    expect(budgetAfter.summary.totalSpentCents).toBe(budgetBefore.summary.totalSpentCents + 10000);

    // Trends total spent increased by 10000 cents
    const trendsAfter = await engine.request<TrendsResponse>('/reports/trends?months=6');
    expect(trendsAfter.summary.totalSpentCents).toBe(trendsBefore.summary.totalSpentCents + 10000);

    // Recurring reminder nextDueDate advanced from 2026-02-18 -> 2026-03-18
    const recurringAfter = await engine.request<RecurringItemDetail[]>('/recurring');
    const internetRec = recurringAfter.find((r) => r.id === 'rec-internet')!;
    expect(internetRec.nextDueDate).toBe('2026-03-18');

    // Re-previewing committed externalId via CSV is detected as already imported
    const extIdRetry = await engine.request<ImportPreviewResponse>('/imports/preview', {
      method: 'POST',
      body: JSON.stringify({
        accountId: 'acc-credit',
        fileName: 'retry.csv',
        content: 'Date,Description,Amount,External ID\n2026-02-25,Different Payee Name,-99.00,EXT-999',
      }),
    });
    expect(extIdRetry.rows[0].isDuplicate).toBe(true);
    expect(extIdRetry.rows[0].duplicateReason).toBe('Already imported (external ID match)');
  });

  it('bundled demo sample CSV previews rule categorization, duplicate detection, recurring matching, and commits cleanly', async () => {
    const { buildDemoSampleCsv } = await import('../sampleCsv');
    const now = new Date(2026, 1, 15);
    const sample = buildDemoSampleCsv(now);
    const { engine } = createTestEngine();

    const preview = await engine.request<ImportPreviewResponse>('/imports/preview', {
      method: 'POST',
      body: JSON.stringify({
        accountId: sample.recommendedAccountId,
        fileName: sample.fileName,
        content: sample.content,
      }),
    });

    expect(preview.fileType).toBe('csv');
    expect(preview.parseErrors).toEqual([]);
    expect(preview.rows.length).toBeGreaterThanOrEqual(4);
    expect(preview.rows.some((r) => r.isDuplicate)).toBe(true);
    expect(preview.rows.some((r) => !r.isDuplicate && r.matchedRuleId !== null)).toBe(true);
    expect(preview.rows.some((r) => !r.isDuplicate && r.matchedRecurringId !== null)).toBe(true);
    expect(preview.rows.some((r) => !r.isDuplicate && r.matchedRuleId === null && r.matchedRecurringId === null)).toBe(true);

    const nonDuplicates = preview.rows.filter((r) => !r.isDuplicate);
    const commit = await engine.request<{ importedCount: number }>('/imports/commit', {
      method: 'POST',
      body: JSON.stringify({
        accountId: sample.recommendedAccountId,
        rows: nonDuplicates.map((r) => ({
          date: r.date,
          payee: r.payee,
          notes: r.notes,
          amountCents: r.amountCents,
          categoryId: r.categoryId,
          recurringItemId: r.matchedRecurringId,
          importHash: r.importHash,
          externalId: r.externalId,
        })),
      }),
    });
    expect(commit.importedCount).toBe(nonDuplicates.length);

    // Client-side CSV Export from Transactions serializes demo ledger rows cleanly
    const exportedTx = await engine.request<TransactionsPageResult>(
      '/transactions?month=2026-02&accountId=acc-checking&limit=100',
    );
    const exportedCsv = serializeTransactionsCsv(exportedTx.transactions);
    expect(exportedCsv).toContain('Date,Account,Payee,Category,Amount,Type,Notes');
    expect(exportedCsv).toContain('Neighborhood Hardware');
    expect(exportedCsv).toContain('-46.25');
  });
});
