import { describe, expect, it } from 'vitest';
import type { DatabaseInspectorColumnMeta } from '@budgetapp/shared';
import {
  formatBytes,
  formatInspectorCell,
  parseInspectorSearchParams,
  serializeRowAsJson,
} from './databaseInspector';

describe('databaseInspector helpers', () => {
  it('formats database byte sizes into readable units', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(4096)).toBe('4.0 KB');
    expect(formatBytes(1_572_864)).toBe('1.50 MB');
  });

  it('formats cells in raw vs readable mode (NULL, cents, booleans, FK lookups)', () => {
    const centsCol: DatabaseInspectorColumnMeta = {
      name: 'amount_cents',
      kind: 'cents',
      nullable: false,
      primaryKey: false,
    };
    const boolCol: DatabaseInspectorColumnMeta = {
      name: 'is_transfer',
      kind: 'boolean',
      nullable: false,
      primaryKey: false,
    };
    const fkCol: DatabaseInspectorColumnMeta = {
      name: 'category_id',
      kind: 'id',
      nullable: true,
      primaryKey: false,
      referencesTable: 'categories',
    };

    const baseOpts = {
      currencyCode: 'USD',
      locale: 'en-US',
      lookups: { categories: { 'cat-1': 'Groceries' } },
    };

    // Raw mode
    expect(formatInspectorCell(-4250, centsCol, { ...baseOpts, mode: 'raw' })).toEqual({
      text: '-4250',
      isNull: false,
      isNumeric: true,
    });
    expect(formatInspectorCell(1, boolCol, { ...baseOpts, mode: 'raw' })).toEqual({
      text: '1',
      isNull: false,
      isNumeric: false,
    });
    expect(formatInspectorCell(null, fkCol, { ...baseOpts, mode: 'raw' })).toEqual({
      text: 'NULL',
      isNull: true,
      isNumeric: false,
    });

    // Readable mode
    expect(formatInspectorCell(-4250, centsCol, { ...baseOpts, mode: 'readable' })).toEqual({
      text: '-$42.50',
      secondaryText: '-4250',
      isNull: false,
      isNumeric: true,
    });
    expect(formatInspectorCell(1, boolCol, { ...baseOpts, mode: 'readable' })).toEqual({
      text: 'true',
      isNull: false,
      isNumeric: false,
    });
    expect(formatInspectorCell(0, boolCol, { ...baseOpts, mode: 'readable' })).toEqual({
      text: 'false',
      isNull: false,
      isNumeric: false,
    });
    expect(formatInspectorCell('cat-1', fkCol, { ...baseOpts, mode: 'readable' })).toEqual({
      text: 'Groceries',
      secondaryText: 'cat-1',
      isNull: false,
      isNumeric: false,
    });
  });

  it('parses URL search params with safe defaults and clamping', () => {
    const empty = parseInspectorSearchParams(new URLSearchParams());
    expect(empty).toEqual({
      table: 'transactions',
      memberId: '',
      search: '',
      sortBy: '',
      sortDir: '',
      page: 1,
      pageSize: 50,
      mode: 'raw',
    });

    const custom = parseInspectorSearchParams(
      new URLSearchParams(
        'table=accounts&memberId=m-1&search=checking&sortBy=name&sortDir=asc&page=3&pageSize=100&mode=readable',
      ),
    );
    expect(custom).toEqual({
      table: 'accounts',
      memberId: 'm-1',
      search: 'checking',
      sortBy: 'name',
      sortDir: 'asc',
      page: 3,
      pageSize: 100,
      mode: 'readable',
    });

    // Invalid table / pageSize / page fall back to safe defaults
    const invalid = parseInspectorSearchParams(
      new URLSearchParams('table=sqlite_master&page=-5&pageSize=999&mode=weird'),
    );
    expect(invalid.table).toBe('transactions');
    expect(invalid.page).toBe(1);
    expect(invalid.pageSize).toBe(50);
    expect(invalid.mode).toBe('raw');
  });

  it('serializes a row as pretty-printed JSON', () => {
    expect(serializeRowAsJson({ id: 'tx-1', amount_cents: -500, notes: null })).toBe(
      JSON.stringify({ id: 'tx-1', amount_cents: -500, notes: null }, null, 2),
    );
  });
});
