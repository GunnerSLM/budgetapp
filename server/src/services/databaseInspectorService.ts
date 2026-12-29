import {
  DATABASE_INSPECTOR_TABLES,
  type DatabaseInspectorCellValue,
  type DatabaseInspectorColumnMeta,
  type DatabaseInspectorMigration,
  type DatabaseInspectorOverview,
  type DatabaseInspectorReferenceTable,
  type DatabaseInspectorTableName,
  type DatabaseInspectorTableResponse,
  type MemberRole,
} from '@budgetapp/shared';
import type { AppDatabase } from '../db/index.js';

export type DatabaseInspectorErrorCode = 'VALIDATION';

export class DatabaseInspectorError extends Error {
  constructor(
    public readonly code: DatabaseInspectorErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'DatabaseInspectorError';
  }
}

export function databaseInspectorErrorStatus(error: DatabaseInspectorError): 400 {
  switch (error.code) {
    case 'VALIDATION':
      return 400;
  }
}

export interface InspectorTableQuery {
  limit?: number;
  offset?: number;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  memberId?: string;
  search?: string;
}

interface TableSpec {
  name: DatabaseInspectorTableName;
  defaultSortColumn: string;
  defaultSortDir: 'asc' | 'desc';
  memberScope:
    | { kind: 'member_id' }
    | { kind: 'self_id' }
    | { kind: 'transaction_join' };
  columns: readonly DatabaseInspectorColumnMeta[];
}

const TABLE_SPECS: Record<DatabaseInspectorTableName, TableSpec> = {
  members: {
    name: 'members',
    defaultSortColumn: 'created_at',
    defaultSortDir: 'asc',
    memberScope: { kind: 'self_id' },
    columns: [
      { name: 'id', kind: 'id', nullable: false, primaryKey: true },
      { name: 'external_identity', kind: 'text', nullable: false, primaryKey: false },
      { name: 'email', kind: 'text', nullable: true, primaryKey: false },
      { name: 'display_name', kind: 'text', nullable: false, primaryKey: false },
      { name: 'role', kind: 'enum', nullable: false, primaryKey: false },
      { name: 'is_active', kind: 'boolean', nullable: false, primaryKey: false },
      { name: 'created_at', kind: 'datetime', nullable: false, primaryKey: false },
    ],
  },
  settings: {
    name: 'settings',
    defaultSortColumn: 'id',
    defaultSortDir: 'asc',
    memberScope: { kind: 'member_id' },
    columns: [
      { name: 'id', kind: 'integer', nullable: false, primaryKey: true },
      { name: 'member_id', kind: 'id', nullable: true, primaryKey: false, referencesTable: 'members' },
      { name: 'currency_code', kind: 'text', nullable: false, primaryKey: false },
      { name: 'locale', kind: 'text', nullable: false, primaryKey: false },
      { name: 'theme', kind: 'enum', nullable: false, primaryKey: false },
    ],
  },
  accounts: {
    name: 'accounts',
    defaultSortColumn: 'created_at',
    defaultSortDir: 'desc',
    memberScope: { kind: 'member_id' },
    columns: [
      { name: 'id', kind: 'id', nullable: false, primaryKey: true },
      { name: 'member_id', kind: 'id', nullable: true, primaryKey: false, referencesTable: 'members' },
      { name: 'name', kind: 'text', nullable: false, primaryKey: false },
      { name: 'type', kind: 'enum', nullable: false, primaryKey: false },
      { name: 'opening_balance_cents', kind: 'cents', nullable: false, primaryKey: false },
      { name: 'opening_balance_date', kind: 'date', nullable: false, primaryKey: false },
      { name: 'is_archived', kind: 'boolean', nullable: false, primaryKey: false },
      { name: 'created_at', kind: 'datetime', nullable: false, primaryKey: false },
    ],
  },
  category_groups: {
    name: 'category_groups',
    defaultSortColumn: 'sort_order',
    defaultSortDir: 'asc',
    memberScope: { kind: 'member_id' },
    columns: [
      { name: 'id', kind: 'id', nullable: false, primaryKey: true },
      { name: 'member_id', kind: 'id', nullable: true, primaryKey: false, referencesTable: 'members' },
      { name: 'name', kind: 'text', nullable: false, primaryKey: false },
      { name: 'kind', kind: 'enum', nullable: false, primaryKey: false },
      { name: 'sort_order', kind: 'integer', nullable: false, primaryKey: false },
    ],
  },
  categories: {
    name: 'categories',
    defaultSortColumn: 'sort_order',
    defaultSortDir: 'asc',
    memberScope: { kind: 'member_id' },
    columns: [
      { name: 'id', kind: 'id', nullable: false, primaryKey: true },
      { name: 'member_id', kind: 'id', nullable: true, primaryKey: false, referencesTable: 'members' },
      { name: 'group_id', kind: 'id', nullable: false, primaryKey: false, referencesTable: 'category_groups' },
      { name: 'name', kind: 'text', nullable: false, primaryKey: false },
      { name: 'icon', kind: 'text', nullable: true, primaryKey: false },
      { name: 'color', kind: 'text', nullable: true, primaryKey: false },
      { name: 'default_monthly_limit_cents', kind: 'cents', nullable: false, primaryKey: false },
      { name: 'rollover_enabled', kind: 'boolean', nullable: false, primaryKey: false },
      { name: 'rollover_start_month', kind: 'text', nullable: true, primaryKey: false },
      { name: 'is_archived', kind: 'boolean', nullable: false, primaryKey: false },
      { name: 'sort_order', kind: 'integer', nullable: false, primaryKey: false },
    ],
  },
  monthly_budgets: {
    name: 'monthly_budgets',
    defaultSortColumn: 'month',
    defaultSortDir: 'desc',
    memberScope: { kind: 'member_id' },
    columns: [
      { name: 'id', kind: 'id', nullable: false, primaryKey: true },
      { name: 'member_id', kind: 'id', nullable: true, primaryKey: false, referencesTable: 'members' },
      { name: 'category_id', kind: 'id', nullable: false, primaryKey: false, referencesTable: 'categories' },
      { name: 'month', kind: 'text', nullable: false, primaryKey: false },
      { name: 'limit_cents', kind: 'cents', nullable: false, primaryKey: false },
    ],
  },
  recurring_items: {
    name: 'recurring_items',
    defaultSortColumn: 'next_due_date',
    defaultSortDir: 'asc',
    memberScope: { kind: 'member_id' },
    columns: [
      { name: 'id', kind: 'id', nullable: false, primaryKey: true },
      { name: 'member_id', kind: 'id', nullable: true, primaryKey: false, referencesTable: 'members' },
      { name: 'name', kind: 'text', nullable: false, primaryKey: false },
      { name: 'payee_pattern', kind: 'text', nullable: false, primaryKey: false },
      { name: 'account_id', kind: 'id', nullable: false, primaryKey: false, referencesTable: 'accounts' },
      { name: 'category_id', kind: 'id', nullable: false, primaryKey: false, referencesTable: 'categories' },
      { name: 'amount_cents', kind: 'cents', nullable: false, primaryKey: false },
      { name: 'cadence', kind: 'enum', nullable: false, primaryKey: false },
      { name: 'next_due_date', kind: 'date', nullable: false, primaryKey: false },
      { name: 'is_active', kind: 'boolean', nullable: false, primaryKey: false },
    ],
  },
  transactions: {
    name: 'transactions',
    defaultSortColumn: 'date',
    defaultSortDir: 'desc',
    memberScope: { kind: 'member_id' },
    columns: [
      { name: 'id', kind: 'id', nullable: false, primaryKey: true },
      { name: 'member_id', kind: 'id', nullable: true, primaryKey: false, referencesTable: 'members' },
      { name: 'account_id', kind: 'id', nullable: false, primaryKey: false, referencesTable: 'accounts' },
      { name: 'date', kind: 'date', nullable: false, primaryKey: false },
      { name: 'payee', kind: 'text', nullable: false, primaryKey: false },
      { name: 'notes', kind: 'text', nullable: true, primaryKey: false },
      { name: 'amount_cents', kind: 'cents', nullable: false, primaryKey: false },
      { name: 'category_id', kind: 'id', nullable: true, primaryKey: false, referencesTable: 'categories' },
      { name: 'is_transfer', kind: 'boolean', nullable: false, primaryKey: false },
      { name: 'transfer_peer_id', kind: 'id', nullable: true, primaryKey: false, referencesTable: 'transactions' },
      { name: 'recurring_item_id', kind: 'id', nullable: true, primaryKey: false, referencesTable: 'recurring_items' },
      { name: 'import_hash', kind: 'text', nullable: true, primaryKey: false },
      { name: 'external_id', kind: 'text', nullable: true, primaryKey: false },
      { name: 'created_at', kind: 'datetime', nullable: false, primaryKey: false },
      { name: 'updated_at', kind: 'datetime', nullable: false, primaryKey: false },
    ],
  },
  transaction_splits: {
    name: 'transaction_splits',
    defaultSortColumn: 'id',
    defaultSortDir: 'asc',
    memberScope: { kind: 'transaction_join' },
    columns: [
      { name: 'id', kind: 'id', nullable: false, primaryKey: true },
      { name: 'transaction_id', kind: 'id', nullable: false, primaryKey: false, referencesTable: 'transactions' },
      { name: 'category_id', kind: 'id', nullable: false, primaryKey: false, referencesTable: 'categories' },
      { name: 'amount_cents', kind: 'cents', nullable: false, primaryKey: false },
      { name: 'memo', kind: 'text', nullable: true, primaryKey: false },
    ],
  },
  categorization_rules: {
    name: 'categorization_rules',
    defaultSortColumn: 'priority',
    defaultSortDir: 'asc',
    memberScope: { kind: 'member_id' },
    columns: [
      { name: 'id', kind: 'id', nullable: false, primaryKey: true },
      { name: 'member_id', kind: 'id', nullable: true, primaryKey: false, referencesTable: 'members' },
      { name: 'match_field', kind: 'enum', nullable: false, primaryKey: false },
      { name: 'match_type', kind: 'enum', nullable: false, primaryKey: false },
      { name: 'pattern', kind: 'text', nullable: false, primaryKey: false },
      { name: 'assign_category_id', kind: 'id', nullable: true, primaryKey: false, referencesTable: 'categories' },
      { name: 'rename_payee', kind: 'text', nullable: true, primaryKey: false },
      { name: 'priority', kind: 'integer', nullable: false, primaryKey: false },
      { name: 'is_active', kind: 'boolean', nullable: false, primaryKey: false },
    ],
  },
  import_profiles: {
    name: 'import_profiles',
    defaultSortColumn: 'name',
    defaultSortDir: 'asc',
    memberScope: { kind: 'member_id' },
    columns: [
      { name: 'id', kind: 'id', nullable: false, primaryKey: true },
      { name: 'member_id', kind: 'id', nullable: true, primaryKey: false, referencesTable: 'members' },
      { name: 'name', kind: 'text', nullable: false, primaryKey: false },
      { name: 'account_id', kind: 'id', nullable: true, primaryKey: false, referencesTable: 'accounts' },
      { name: 'date_column', kind: 'text', nullable: false, primaryKey: false },
      { name: 'date_format', kind: 'text', nullable: false, primaryKey: false },
      { name: 'payee_column', kind: 'text', nullable: false, primaryKey: false },
      { name: 'amount_column', kind: 'text', nullable: true, primaryKey: false },
      { name: 'inflow_column', kind: 'text', nullable: true, primaryKey: false },
      { name: 'outflow_column', kind: 'text', nullable: true, primaryKey: false },
      { name: 'invert_sign', kind: 'boolean', nullable: false, primaryKey: false },
      { name: 'skip_rows', kind: 'integer', nullable: false, primaryKey: false },
    ],
  },
};

function readMigrations(db: AppDatabase): DatabaseInspectorMigration[] {
  const tableExists = db.$client
    .prepare(
      `SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'`,
    )
    .get();
  if (!tableExists) return [];

  const rows = db.$client
    .prepare(
      `SELECT id, hash, created_at FROM "__drizzle_migrations" ORDER BY id ASC`,
    )
    .all() as Array<{ id: number; hash: string; created_at: number }>;

  return rows.map((row) => ({
    id: row.id,
    hash: row.hash,
    createdAt: row.created_at,
  }));
}

export function getDatabaseOverview(db: AppDatabase): DatabaseInspectorOverview {
  const pageCount = Number(db.$client.pragma('page_count', { simple: true }) ?? 0);
  const pageSize = Number(db.$client.pragma('page_size', { simple: true }) ?? 0);
  const journalMode = String(db.$client.pragma('journal_mode', { simple: true }) ?? 'unknown');

  const migrations = readMigrations(db);
  const latestMigration = migrations.length > 0 ? migrations[migrations.length - 1]! : null;

  const tables = DATABASE_INSPECTOR_TABLES.map((tableName) => {
    const spec = TABLE_SPECS[tableName];
    const row = db.$client
      .prepare(`SELECT COUNT(*) AS cnt FROM "${spec.name}"`)
      .get() as { cnt: number };
    return {
      name: spec.name,
      rowCount: Number(row.cnt),
      columns: [...spec.columns],
    };
  });

  const memberRows = db.$client
    .prepare(
      `SELECT id, display_name, role, is_active FROM "members" ORDER BY created_at ASC`,
    )
    .all() as Array<{
      id: string;
      display_name: string;
      role: MemberRole;
      is_active: number;
    }>;

  return {
    databaseSizeBytes: pageCount * pageSize,
    journalMode,
    migrationsCount: migrations.length,
    latestMigration,
    migrations,
    tables,
    members: memberRows.map((m) => ({
      id: m.id,
      displayName: m.display_name,
      role: m.role,
      isActive: Boolean(m.is_active),
    })),
  };
}

function escapeLikePattern(raw: string): string {
  return raw.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

function resolveTableSpec(tableName: string): TableSpec {
  if (!Object.prototype.hasOwnProperty.call(TABLE_SPECS, tableName)) {
    throw new DatabaseInspectorError(
      'VALIDATION',
      `Table "${tableName}" is not available in the Database Inspector`,
    );
  }
  return TABLE_SPECS[tableName as DatabaseInspectorTableName];
}

function loadLookupsForPage(
  db: AppDatabase,
  columns: readonly DatabaseInspectorColumnMeta[],
  rows: Record<string, DatabaseInspectorCellValue>[],
): Partial<Record<DatabaseInspectorReferenceTable, Record<string, string>>> {
  const idsByRef = new Map<DatabaseInspectorReferenceTable, Set<string>>();

  for (const col of columns) {
    if (!col.referencesTable) continue;
    for (const row of rows) {
      const val = row[col.name];
      if (typeof val === 'string' && val.length > 0) {
        let set = idsByRef.get(col.referencesTable);
        if (!set) {
          set = new Set<string>();
          idsByRef.set(col.referencesTable, set);
        }
        set.add(val);
      }
    }
  }

  const lookups: Partial<Record<DatabaseInspectorReferenceTable, Record<string, string>>> = {};

  for (const [refTable, idSet] of idsByRef) {
    const ids = [...idSet];
    if (ids.length === 0) continue;
    const placeholders = ids.map(() => '?').join(', ');

    let sql: string;
    switch (refTable) {
      case 'members':
        sql = `SELECT id, display_name AS label FROM "members" WHERE id IN (${placeholders})`;
        break;
      case 'accounts':
        sql = `SELECT id, name AS label FROM "accounts" WHERE id IN (${placeholders})`;
        break;
      case 'category_groups':
        sql = `SELECT id, name AS label FROM "category_groups" WHERE id IN (${placeholders})`;
        break;
      case 'categories':
        sql = `SELECT id, name AS label FROM "categories" WHERE id IN (${placeholders})`;
        break;
      case 'recurring_items':
        sql = `SELECT id, name AS label FROM "recurring_items" WHERE id IN (${placeholders})`;
        break;
      case 'transactions':
        sql = `SELECT id, (date || ' · ' || payee) AS label FROM "transactions" WHERE id IN (${placeholders})`;
        break;
    }

    const found = db.$client.prepare(sql).all(...ids) as Array<{ id: string; label: string }>;
    const map: Record<string, string> = {};
    for (const item of found) {
      map[item.id] = item.label;
    }
    lookups[refTable] = map;
  }

  return lookups;
}

export function queryInspectorTable(
  db: AppDatabase,
  tableName: string,
  query: InspectorTableQuery = {},
): DatabaseInspectorTableResponse {
  const spec = resolveTableSpec(tableName);

  const rawLimit = query.limit ?? 50;
  const limit = Math.min(Math.max(Math.trunc(Number.isFinite(rawLimit) ? rawLimit : 50), 1), 500);
  const rawOffset = query.offset ?? 0;
  const offset = Math.max(Math.trunc(Number.isFinite(rawOffset) ? rawOffset : 0), 0);

  const sortBy = query.sortBy?.trim() || spec.defaultSortColumn;
  const validColumnNames = new Set(spec.columns.map((c) => c.name));
  if (!validColumnNames.has(sortBy)) {
    throw new DatabaseInspectorError(
      'VALIDATION',
      `Invalid sort column "${sortBy}" for table "${spec.name}"`,
    );
  }

  const sortDir: 'asc' | 'desc' =
    query.sortDir === 'asc' || query.sortDir === 'desc' ? query.sortDir : spec.defaultSortDir;

  const whereClauses: string[] = [];
  const params: unknown[] = [];

  const memberId = query.memberId?.trim();
  if (memberId) {
    switch (spec.memberScope.kind) {
      case 'member_id':
        whereClauses.push(`t."member_id" = ?`);
        params.push(memberId);
        break;
      case 'self_id':
        whereClauses.push(`t."id" = ?`);
        params.push(memberId);
        break;
      case 'transaction_join':
        whereClauses.push(
          `EXISTS (SELECT 1 FROM "transactions" tx WHERE tx."id" = t."transaction_id" AND tx."member_id" = ?)`,
        );
        params.push(memberId);
        break;
    }
  }

  const search = query.search?.trim();
  if (search) {
    const searchableCols = spec.columns.filter(
      (c) =>
        c.kind === 'text' ||
        c.kind === 'id' ||
        c.kind === 'enum' ||
        c.kind === 'date' ||
        c.kind === 'datetime',
    );
    if (searchableCols.length > 0) {
      const pattern = `%${escapeLikePattern(search)}%`;
      const orParts = searchableCols.map((c) => {
        params.push(pattern);
        return `LOWER(COALESCE(t."${c.name}", '')) LIKE LOWER(?) ESCAPE '\\'`;
      });
      whereClauses.push(`(${orParts.join(' OR ')})`);
    }
  }

  const whereSql = whereClauses.length > 0 ? ` WHERE ${whereClauses.join(' AND ')}` : '';
  const selectCols = spec.columns.map((c) => `t."${c.name}"`).join(', ');
  const directionSql = sortDir === 'asc' ? 'ASC' : 'DESC';

  const countRow = db.$client
    .prepare(`SELECT COUNT(*) AS cnt FROM "${spec.name}" t${whereSql}`)
    .get(...params) as { cnt: number };

  const rows = db.$client
    .prepare(
      `SELECT ${selectCols} FROM "${spec.name}" t${whereSql} ORDER BY t."${sortBy}" ${directionSql}, t."${spec.columns[0]!.name}" ASC LIMIT ? OFFSET ?`,
    )
    .all(...params, limit, offset) as Record<string, DatabaseInspectorCellValue>[];

  const lookups = loadLookupsForPage(db, spec.columns, rows);

  return {
    table: spec.name,
    columns: [...spec.columns],
    rows,
    total: Number(countRow.cnt),
    limit,
    offset,
    sortBy,
    sortDir,
    lookups,
  };
}
