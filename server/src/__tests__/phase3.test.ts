import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type Database from 'better-sqlite3';
import { createDatabase } from '../db/index.js';
import { seedDatabase } from '../db/seed.js';
import { createApp } from '../app.js';

describe('BudgetApp Phase 3 — Rules, CSV/OFX Import & Recurring Bills', () => {
  let sqlite: Database.Database;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    const conn = createDatabase(':memory:');
    sqlite = conn.sqlite;
    seedDatabase(conn.db);
    app = createApp(conn.db);
  });

  afterEach(() => {
    sqlite.close();
  });

  async function req(path: string, init?: RequestInit) {
    const res = await app.request(path, {
      ...init,
      headers: {
        'content-type': 'application/json',
        ...(init?.headers ?? {}),
      },
    });
    const json = await res.json();
    return { status: res.status, json };
  }

  it('creates rules and applies them retroactively to uncategorized transactions', async () => {
    const { json: checking } = await req('/api/accounts', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Checking',
        type: 'checking',
        openingBalanceCents: 100000,
        openingBalanceDate: '2026-12-01',
      }),
    });

    const { json: groups } = await req('/api/categories');
    const allCats = groups.flatMap(
      (g: { categories: { id: string; name: string }[] }) => g.categories,
    );
    const coffee = allCats.find((c: { name: string }) => c.name === 'Coffee & Treats');

    // Create uncategorized transaction
    const { json: tx } = await req('/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'standard',
        accountId: checking.id,
        date: '2026-12-02',
        payee: 'STARBUCKS STORE #1234',
        amountCents: -650,
        categoryId: null,
      }),
    });
    expect(tx.categoryId).toBeNull();

    // Create rule
    const { status: ruleStatus } = await req('/api/rules', {
      method: 'POST',
      body: JSON.stringify({
        matchField: 'payee',
        matchType: 'contains',
        pattern: 'starbucks',
        assignCategoryId: coffee.id,
        renamePayee: 'Starbucks',
        priority: 1,
      }),
    });
    expect(ruleStatus).toBe(201);

    // Apply retroactively
    const { status: applyStatus, json: applyResult } = await req('/api/rules/apply', {
      method: 'POST',
    });
    expect(applyStatus).toBe(200);
    expect(applyResult.updatedCount).toBe(1);

    const { json: updatedTx } = await req(`/api/transactions/${tx.id}`);
    expect(updatedTx.categoryId).toBe(coffee.id);
    expect(updatedTx.payee).toBe('Starbucks');
  });

  it('previews CSV with rule matching, recurring auto-matching, and deduplication, then commits atomically', async () => {
    const { json: checking } = await req('/api/accounts', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Checking',
        type: 'checking',
        openingBalanceCents: 200000,
        openingBalanceDate: '2026-12-01',
      }),
    });

    const { json: groups } = await req('/api/categories');
    const allCats = groups.flatMap(
      (g: { categories: { id: string; name: string }[] }) => g.categories,
    );
    const groceries = allCats.find((c: { name: string }) => c.name === 'Groceries');
    const subs = allCats.find((c: { name: string }) => c.name === 'Subscriptions');

    // Existing manual transaction (to test duplicate detection)
    await req('/api/transactions', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'standard',
        accountId: checking.id,
        date: '2026-12-01',
        payee: 'Whole Foods',
        amountCents: -5400,
        categoryId: groceries.id,
      }),
    });

    // Rule for Trader Joes
    await req('/api/rules', {
      method: 'POST',
      body: JSON.stringify({
        matchField: 'payee',
        matchType: 'contains',
        pattern: 'TRADER JOE',
        assignCategoryId: groceries.id,
        renamePayee: 'Trader Joes',
      }),
    });

    // Recurring bill for Spotify
    const { json: spotifyRec } = await req('/api/recurring', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Spotify',
        payeePattern: 'SPOTIFY',
        accountId: checking.id,
        categoryId: subs.id,
        amountCents: -1199,
        cadence: 'monthly',
        nextDueDate: '2026-12-05',
      }),
    });

    const csv = [
      'Date,Description,Amount',
      '12/01/2026,Whole Foods,-54.00',
      '12/02/2026,TRADER JOES #402,-82.50',
      '12/05/2026,SPOTIFY USA,-11.99',
    ].join('\n');

    const { status, json: preview } = await req('/api/imports/preview', {
      method: 'POST',
      body: JSON.stringify({
        accountId: checking.id,
        fileName: 'chase.csv',
        content: csv,
      }),
    });

    expect(status).toBe(200);
    expect(preview.fileType).toBe('csv');
    expect(preview.rows).toHaveLength(3);

    // Row 0: duplicate of manual Whole Foods entry
    expect(preview.rows[0].isDuplicate).toBe(true);

    // Row 1: matched rule -> renamed & categorized
    expect(preview.rows[1].isDuplicate).toBe(false);
    expect(preview.rows[1].payee).toBe('Trader Joes');
    expect(preview.rows[1].categoryId).toBe(groceries.id);

    // Row 2: matched recurring bill -> categorized & linked
    expect(preview.rows[2].isDuplicate).toBe(false);
    expect(preview.rows[2].matchedRecurringId).toBe(spotifyRec.id);
    expect(preview.rows[2].categoryId).toBe(subs.id);

    // Commit non-duplicate rows
    const toCommit = preview.rows
      .filter((r: { isDuplicate: boolean }) => !r.isDuplicate)
      .map((r: any) => ({
        date: r.date,
        payee: r.payee,
        notes: r.notes,
        amountCents: r.amountCents,
        categoryId: r.categoryId,
        recurringItemId: r.matchedRecurringId,
        importHash: r.importHash,
        externalId: r.externalId,
      }));

    const { status: commitStatus, json: commitRes } = await req('/api/imports/commit', {
      method: 'POST',
      body: JSON.stringify({
        accountId: checking.id,
        rows: toCommit,
      }),
    });
    expect(commitStatus).toBe(201);
    expect(commitRes.importedCount).toBe(2);

    // Recurring Spotify nextDueDate should have advanced to 2027-01-05
    const { json: recList } = await req('/api/recurring');
    const updatedSpotify = recList.find((r: { id: string }) => r.id === spotifyRec.id);
    expect(updatedSpotify.nextDueDate).toBe('2027-01-05');
  });

  it('parses OFX files with FITID deduplication and supports one-click recurring logging', async () => {
    const { json: checking } = await req('/api/accounts', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Checking',
        type: 'checking',
        openingBalanceCents: 100000,
        openingBalanceDate: '2026-12-01',
      }),
    });

    const { json: groups } = await req('/api/categories');
    const allCats = groups.flatMap(
      (g: { categories: { id: string; name: string }[] }) => g.categories,
    );
    const rent = allCats.find((c: { name: string }) => c.name === 'Rent / Mortgage');

    const ofx = `
<OFX>
  <BANKMSGSRSV1>
    <STMTTRNRS>
      <STMTRS>
        <BANKTRANLIST>
          <STMTTRN>
            <TRNTYPE>DEBIT
            <DTPOSTED>20261202120000
            <TRNAMT>-45.25
            <FITID>OFX-UNIQUE-001
            <NAME>LOCAL MARKET
          </STMTTRN>
        </BANKTRANLIST>
      </STMTRS>
    </STMTTRNRS>
  </BANKMSGSRSV1>
</OFX>`;

    const { json: firstPreview } = await req('/api/imports/preview', {
      method: 'POST',
      body: JSON.stringify({
        accountId: checking.id,
        fileName: 'statement.ofx',
        content: ofx,
      }),
    });
    expect(firstPreview.fileType).toBe('ofx');
    expect(firstPreview.rows).toHaveLength(1);
    expect(firstPreview.rows[0].amountCents).toBe(-4525);
    expect(firstPreview.rows[0].externalId).toBe('OFX-UNIQUE-001');
    expect(firstPreview.rows[0].isDuplicate).toBe(false);

    // Commit it
    await req('/api/imports/commit', {
      method: 'POST',
      body: JSON.stringify({
        accountId: checking.id,
        rows: [
          {
            date: firstPreview.rows[0].date,
            payee: firstPreview.rows[0].payee,
            amountCents: firstPreview.rows[0].amountCents,
            importHash: firstPreview.rows[0].importHash,
            externalId: firstPreview.rows[0].externalId,
          },
        ],
      }),
    });

    // Re-preview same OFX -> flagged as duplicate via FITID
    const { json: secondPreview } = await req('/api/imports/preview', {
      method: 'POST',
      body: JSON.stringify({
        accountId: checking.id,
        fileName: 'statement.ofx',
        content: ofx,
      }),
    });
    expect(secondPreview.rows[0].isDuplicate).toBe(true);
    expect(secondPreview.rows[0].duplicateReason).toContain('external ID');

    // Recurring one-click log + overview inclusion
    const { json: rentRec } = await req('/api/recurring', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Apartment Rent',
        payeePattern: 'LANDLORD',
        accountId: checking.id,
        categoryId: rent.id,
        amountCents: -180000,
        cadence: 'monthly',
        nextDueDate: '2026-12-01',
      }),
    });

    const { json: ovBefore } = await req('/api/reports/overview?month=2026-12');
    expect(ovBefore.upcomingRecurring).toHaveLength(1);

    const { status: logStatus, json: logged } = await req(`/api/recurring/${rentRec.id}/log`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    expect(logStatus).toBe(201);
    expect(logged.transaction.amountCents).toBe(-180000);
    expect(logged.recurringItem.nextDueDate).toBe('2027-01-01');

    // No longer due in 2026-12
    const { json: ovAfter } = await req('/api/reports/overview?month=2026-12');
    expect(ovAfter.upcomingRecurring).toHaveLength(0);
  });
});
