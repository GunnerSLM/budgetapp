import { parseCurrencyToCents } from './money.js';
import { isValidIsoDate, type CsvColumnMapping, type ImportPreviewRequest } from './schemas.js';

interface StatementItem {
  date: string;
  payee: string;
  notes: string | null;
  amountCents: number;
  externalId: string | null;
}

interface StatementReading {
  fileType: 'csv' | 'ofx';
  detectedHeaders: string[];
  suggestedMapping: CsvColumnMapping | null;
  items: StatementItem[];
  parseErrors: string[];
}

const EXTERNAL_ID_HEADER = /^(external[\s_-]?id|fitid|transaction[\s_-]?id)$/i;

/** RFC 4180 CSV parser supporting quoted fields and escaped quotes. Blank rows are dropped. */
function parseCsvMatrix(content: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  const normalized = content.replace(/^\uFEFF/, ''); // strip UTF-8 BOM

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    const next = normalized[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      row.push(field.trim());
      rows.push(row);
      row = [];
      field = '';
      if (ch === '\r' && next === '\n') i++;
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    rows.push(row);
  }

  return rows.filter((r) => r.some((cell) => cell.length > 0));
}

function parseFlexibleDate(raw: string, format = 'auto'): string | null {
  const s = raw.trim();

  const validate = (y: string, m: string, d: string): string | null => {
    const candidate = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
    return isValidIsoDate(candidate) ? candidate : null;
  };

  // YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    return validate(y, m, d);
  }

  // MM/DD/YYYY by default. DD/MM/YYYY when requested, or when "auto" sees a first component > 12.
  const slashMatch = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})/);
  if (slashMatch) {
    const [, first, second, yRaw] = slashMatch;
    const y = yRaw.length === 2 ? `20${yRaw}` : yRaw;
    const dayFirst =
      format === 'DD/MM/YYYY' ||
      (format === 'auto' && Number(first) > 12 && Number(second) <= 12);
    return dayFirst ? validate(y, second, first) : validate(y, first, second);
  }

  // Compact YYYYMMDD, optionally followed by an OFX time
  const compact = s.match(/^(\d{4})(\d{2})(\d{2})/);
  if (compact) {
    const [, y, m, d] = compact;
    return validate(y, m, d);
  }

  return null;
}

function suggestCsvMapping(headers: string[]): CsvColumnMapping {
  const find = (patterns: RegExp[]) =>
    headers.find((h) => patterns.some((p) => p.test(h.trim().toLowerCase()))) ?? null;

  const dateColumn = find([/^date$/, /transaction\s*date/, /post\s*date/, /date/]) ?? headers[0];
  const payeeColumn =
    find([/^payee$/, /^description$/, /^merchant$/, /^name$/, /description/, /memo/]) ??
    headers[1] ??
    headers[0];

  const amountColumn = find([/^amount$/, /amount/]);
  const inflowColumn = find([/^credit$/, /^inflow$/, /^deposit$/]);
  const outflowColumn = find([/^debit$/, /^outflow$/, /^withdrawal$/]);

  return {
    dateColumn,
    dateFormat: 'auto',
    payeeColumn,
    amountColumn: amountColumn ?? (inflowColumn || outflowColumn ? null : headers[2] ?? null),
    inflowColumn: amountColumn ? null : inflowColumn,
    outflowColumn: amountColumn ? null : outflowColumn,
    invertSign: false,
    skipRows: 0,
  };
}

function readCsvStatement(content: string, requestedMapping?: CsvColumnMapping): StatementReading {
  const skipRows = requestedMapping?.skipRows ?? 0;
  const [headers, ...dataRows] = parseCsvMatrix(content).slice(skipRows);

  if (!headers) {
    return {
      fileType: 'csv',
      detectedHeaders: [],
      suggestedMapping: null,
      items: [],
      parseErrors: ['CSV file appears to be empty.'],
    };
  }

  const suggestedMapping = suggestCsvMapping(headers);
  const mapping = requestedMapping ?? suggestedMapping;
  const items: StatementItem[] = [];
  const parseErrors: string[] = [];

  const indexOfColumn = (column?: string | null) => (column ? headers.indexOf(column) : -1);
  const dateIdx = indexOfColumn(mapping.dateColumn);
  const payeeIdx = indexOfColumn(mapping.payeeColumn);
  const amountIdx = indexOfColumn(mapping.amountColumn);
  const inflowIdx = indexOfColumn(mapping.inflowColumn);
  const outflowIdx = indexOfColumn(mapping.outflowColumn);
  const externalIdIdx = headers.findIndex((h) => EXTERNAL_ID_HEADER.test(h));

  dataRows.forEach((row, idx) => {
    // Cells are already trimmed. An unmapped (-1) or missing cell reads as blank.
    const cell = (column: number) => row[column] ?? '';
    const centsOrZero = (column: number) =>
      cell(column) ? (parseCurrencyToCents(cell(column)) ?? 0) : 0;

    const date = parseFlexibleDate(cell(dateIdx), mapping.dateFormat);
    const payee = cell(payeeIdx);
    let amountCents = cell(amountIdx)
      ? parseCurrencyToCents(cell(amountIdx))
      : Math.abs(centsOrZero(inflowIdx)) - Math.abs(centsOrZero(outflowIdx));

    if (amountCents && mapping.invertSign) amountCents = -amountCents;

    if (!date || !amountCents || !payee) {
      // +2: rows are numbered from 1, and the header row comes first
      parseErrors.push(`Row ${idx + 2 + skipRows}: could not parse date, payee, or amount.`);
      return;
    }

    items.push({ date, payee, notes: null, amountCents, externalId: cell(externalIdIdx) || null });
  });

  return { fileType: 'csv', detectedHeaders: headers, suggestedMapping, items, parseErrors };
}

/** Reads the <STMTTRN> blocks of OFX/QFX 1.x (SGML) and 2.x (XML) statements. */
function readOfxStatement(content: string): StatementReading {
  const items: StatementItem[] = [];
  const parseErrors: string[] = [];

  const blocks =
    content.match(/<STMTTRN>[\s\S]*?(?:<\/STMTTRN>|(?=<STMTTRN>|<\/BANKTRANLIST>))/gi) ?? [];
  if (blocks.length === 0) {
    parseErrors.push('No <STMTTRN> transaction blocks found in OFX/QFX file.');
  }

  const extractTag = (block: string, tag: string): string | null =>
    block.match(new RegExp(`<${tag}>([^<\\r\\n]+)`, 'i'))?.[1].trim() ?? null;

  blocks.forEach((block, idx) => {
    const rawDate = extractTag(block, 'DTPOSTED');
    const rawAmount = extractTag(block, 'TRNAMT');
    const name = extractTag(block, 'NAME');
    const memo = extractTag(block, 'MEMO');

    const date = rawDate ? parseFlexibleDate(rawDate) : null;
    const amountCents = rawAmount ? parseCurrencyToCents(rawAmount) : null;

    if (!date || !amountCents) {
      parseErrors.push(`Skipped OFX entry #${idx + 1}: invalid date or amount.`);
      return;
    }

    items.push({
      date,
      payee: name || memo || 'Unknown Payee',
      notes: name && memo && name !== memo ? memo : null,
      amountCents,
      externalId: extractTag(block, 'FITID'),
    });
  });

  return { fileType: 'ofx', detectedHeaders: [], suggestedMapping: null, items, parseErrors };
}

export function isOfxStatement({
  fileName,
  content,
}: Pick<ImportPreviewRequest, 'fileName' | 'content'>): boolean {
  return /\.(ofx|qfx)$/i.test(fileName) || /<OFX>|<STMTTRN>/i.test(content);
}

export function readStatement(
  request: Pick<ImportPreviewRequest, 'fileName' | 'content' | 'mapping'>,
): StatementReading {
  return isOfxStatement(request)
    ? readOfxStatement(request.content)
    : readCsvStatement(request.content, request.mapping);
}
