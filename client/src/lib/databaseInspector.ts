import {
  DATABASE_INSPECTOR_TABLES,
  formatCents,
  type DatabaseInspectorCellValue,
  type DatabaseInspectorColumnMeta,
  type DatabaseInspectorReferenceTable,
  type DatabaseInspectorTableName,
} from '@budgetapp/shared';

export type InspectorDisplayMode = 'raw' | 'readable';
export type InspectorPageSize = 25 | 50 | 100;

export interface InspectorUrlState {
  table: DatabaseInspectorTableName;
  memberId: string;
  search: string;
  sortBy: string;
  sortDir: 'asc' | 'desc' | '';
  page: number;
  pageSize: InspectorPageSize;
  mode: InspectorDisplayMode;
}

export interface FormattedInspectorCell {
  text: string;
  secondaryText?: string;
  isNull: boolean;
  isNumeric: boolean;
}

const VALID_TABLES = new Set<string>(DATABASE_INSPECTOR_TABLES);
const VALID_PAGE_SIZES = new Set<number>([25, 50, 100]);

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(2)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

export function formatInspectorCell(
  value: DatabaseInspectorCellValue,
  column: DatabaseInspectorColumnMeta,
  options: {
    mode: InspectorDisplayMode;
    currencyCode: string;
    locale: string;
    lookups?: Partial<Record<DatabaseInspectorReferenceTable, Record<string, string>>>;
  },
): FormattedInspectorCell {
  const isNumeric = column.kind === 'cents' || column.kind === 'integer';

  if (value === null || value === undefined) {
    return { text: 'NULL', isNull: true, isNumeric: false };
  }

  if (options.mode === 'raw') {
    return { text: String(value), isNull: false, isNumeric };
  }

  if (column.kind === 'cents' && typeof value === 'number') {
    return {
      text: formatCents(value, options.currencyCode, options.locale),
      secondaryText: String(value),
      isNull: false,
      isNumeric: true,
    };
  }

  if (column.kind === 'boolean') {
    return {
      text: value === 1 || value === '1' ? 'true' : 'false',
      isNull: false,
      isNumeric: false,
    };
  }

  if (column.referencesTable && typeof value === 'string') {
    const resolved = options.lookups?.[column.referencesTable]?.[value];
    if (resolved) {
      return {
        text: resolved,
        secondaryText: value,
        isNull: false,
        isNumeric: false,
      };
    }
  }

  return { text: String(value), isNull: false, isNumeric };
}

export function parseInspectorSearchParams(params: URLSearchParams): InspectorUrlState {
  const rawTable = params.get('table') ?? '';
  const table: DatabaseInspectorTableName = VALID_TABLES.has(rawTable)
    ? (rawTable as DatabaseInspectorTableName)
    : 'transactions';

  const memberId = params.get('memberId') ?? '';
  const search = params.get('search') ?? '';
  const sortBy = params.get('sortBy') ?? '';
  const rawSortDir = params.get('sortDir');
  const sortDir: 'asc' | 'desc' | '' =
    rawSortDir === 'asc' || rawSortDir === 'desc' ? rawSortDir : '';

  const parsedPage = Number.parseInt(params.get('page') ?? '1', 10);
  const page = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;

  const parsedPageSize = Number.parseInt(params.get('pageSize') ?? '50', 10);
  const pageSize: InspectorPageSize = VALID_PAGE_SIZES.has(parsedPageSize)
    ? (parsedPageSize as InspectorPageSize)
    : 50;

  const rawMode = params.get('mode');
  const mode: InspectorDisplayMode = rawMode === 'readable' ? 'readable' : 'raw';

  return { table, memberId, search, sortBy, sortDir, page, pageSize, mode };
}

export function serializeRowAsJson(row: Record<string, DatabaseInspectorCellValue>): string {
  return JSON.stringify(row, null, 2);
}
