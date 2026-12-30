import {
  createImportProfileSchema,
  importCommitRequestSchema,
  importPreviewRequestSchema,
  isValidIsoDate,
  parseCurrencyToCents,
  updateImportProfileSchema,
  type CsvColumnMapping,
  type ImportCommitRequest,
  type ImportPreviewRequest,
  type ImportPreviewResponse,
  type ImportPreviewRow,
  type ImportProfileDetail,
} from '@budgetapp/shared';
import { ApiError } from '../../lib/api';
import type { DemoImportProfileRecord, DemoRouteContext, DemoRouteHandler, DemoState } from '../types';
import { matchDemoImportRecurring, reconcileDemoImportRecurring } from './recurring';
import { matchDemoRuleCandidates } from './rules';

function assertAccountExists(state: DemoState, accountId: string): void {
  if (!state.accounts.some((a) => a.id === accountId)) {
    throw new ApiError('Account not found', 404);
  }
}

function toImportProfileDetail(row: DemoImportProfileRecord): ImportProfileDetail {
  return {
    id: row.id,
    name: row.name,
    accountId: row.accountId,
    dateColumn: row.dateColumn,
    dateFormat: row.dateFormat,
    payeeColumn: row.payeeColumn,
    amountColumn: row.amountColumn,
    inflowColumn: row.inflowColumn,
    outflowColumn: row.outflowColumn,
    invertSign: row.invertSign,
    skipRows: row.skipRows,
  };
}

function normalizePayee(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Pure synchronous deterministic 64-bit hex hash (double 32-bit FNV-1a) for browser-safe
 * import deduplication without Node crypto or async WebCrypto.
 */
function deterministicHexHash(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + ((i & 0xff) << 8);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const part2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${part1}${part2}`;
}

function computeImportHash(
  accountId: string,
  date: string,
  amountCents: number,
  payee: string,
  occurrence = 1,
): string {
  const base = `${accountId}|${date}|${amountCents}|${normalizePayee(payee)}`;
  const input = occurrence > 1 ? `${base}|#${occurrence}` : base;
  return deterministicHexHash(input);
}

/**
 * RFC-4180 compliant CSV parser supporting quoted fields and escaped quotes.
 */
function parseCsvMatrix(content: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  const normalized = content.replace(/^\uFEFF/, '');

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
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field.trim());
        field = '';
      } else if (ch === '\r' && next === '\n') {
        row.push(field.trim());
        rows.push(row);
        row = [];
        field = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        row.push(field.trim());
        rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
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
  if (!s) return null;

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

  // DD/MM/YYYY when explicitly requested
  if (format === 'DD/MM/YYYY') {
    const dmy = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})/);
    if (dmy) {
      const [, d, m, yRaw] = dmy;
      const y = yRaw.length === 2 ? `20${yRaw}` : yRaw;
      return validate(y, m, d);
    }
  }

  // MM/DD/YYYY (default) or auto-detected DD/MM/YYYY when first component > 12
  const slashMatch = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})/);
  if (slashMatch) {
    const [, first, second, yRaw] = slashMatch;
    const y = yRaw.length === 2 ? `20${yRaw}` : yRaw;
    if (format === 'auto' && Number(first) > 12 && Number(second) <= 12) {
      return validate(y, second, first);
    }
    return validate(y, first, second);
  }

  // OFX YYYYMMDD...
  const compact = s.match(/^(\d{4})(\d{2})(\d{2})/);
  if (compact) {
    const [, y, m, d] = compact;
    return validate(y, m, d);
  }

  return null;
}

function suggestCsvMapping(headers: string[]): CsvColumnMapping | null {
  if (headers.length === 0) return null;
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

interface RawParsedTx {
  date: string;
  payee: string;
  notes: string | null;
  amountCents: number;
  externalId: string | null;
}

function parseOfxTransactions(content: string): {
  items: RawParsedTx[];
  errors: string[];
} {
  const items: RawParsedTx[] = [];
  const errors: string[] = [];

  const blocks = content.match(/<STMTTRN>[\s\S]*?(?:<\/STMTTRN>|(?=<STMTTRN>|<\/BANKTRANLIST>))/gi);
  if (!blocks || blocks.length === 0) {
    errors.push('No <STMTTRN> transaction blocks found in OFX/QFX file.');
    return { items, errors };
  }

  const extractTag = (block: string, tag: string): string | null => {
    const re = new RegExp(`<${tag}>([^<\\r\\n]+)`, 'i');
    const match = block.match(re);
    return match ? match[1].trim() : null;
  };

  blocks.forEach((block, idx) => {
    const rawDate = extractTag(block, 'DTPOSTED');
    const rawAmt = extractTag(block, 'TRNAMT');
    const name = extractTag(block, 'NAME');
    const memo = extractTag(block, 'MEMO');
    const fitid = extractTag(block, 'FITID');

    const date = rawDate ? parseFlexibleDate(rawDate) : null;
    const amountCents = rawAmt ? parseCurrencyToCents(rawAmt) : null;
    const payee = name || memo || 'Unknown Payee';
    const notes = name && memo && name !== memo ? memo : null;

    if (!date || amountCents === null || amountCents === 0) {
      errors.push(`Skipped OFX entry #${idx + 1}: invalid date or amount.`);
      return;
    }

    items.push({
      date,
      payee,
      notes,
      amountCents,
      externalId: fitid,
    });
  });

  return { items, errors };
}

function previewDemoImport(state: DemoState, input: ImportPreviewRequest): ImportPreviewResponse {
  assertAccountExists(state, input.accountId);

  const lowerName = input.fileName.toLowerCase();
  const isOfx =
    lowerName.endsWith('.ofx') ||
    lowerName.endsWith('.qfx') ||
    /<OFX>|<STMTTRN>/i.test(input.content);

  const fileType: 'csv' | 'ofx' = isOfx ? 'ofx' : 'csv';
  let detectedHeaders: string[] = [];
  let suggestedMapping: CsvColumnMapping | null = null;
  const rawItems: RawParsedTx[] = [];
  const parseErrors: string[] = [];

  if (fileType === 'ofx') {
    const parsed = parseOfxTransactions(input.content);
    rawItems.push(...parsed.items);
    parseErrors.push(...parsed.errors);
  } else {
    const matrix = parseCsvMatrix(input.content);
    const skipRows = input.mapping?.skipRows ?? 0;
    const effectiveMatrix = matrix.slice(skipRows);

    if (effectiveMatrix.length === 0) {
      return {
        fileType: 'csv',
        detectedHeaders: [],
        suggestedMapping: null,
        rows: [],
        parseErrors: ['CSV file appears to be empty.'],
      };
    }

    detectedHeaders = effectiveMatrix[0];
    suggestedMapping = suggestCsvMapping(detectedHeaders);
    const mapping = input.mapping ?? suggestedMapping;

    if (mapping) {
      const idxOf = (col?: string | null) =>
        col ? detectedHeaders.findIndex((h) => h === col) : -1;

      const dateIdx = idxOf(mapping.dateColumn);
      const payeeIdx = idxOf(mapping.payeeColumn);
      const amountIdx = idxOf(mapping.amountColumn);
      const inflowIdx = idxOf(mapping.inflowColumn);
      const outflowIdx = idxOf(mapping.outflowColumn);

      for (let i = 1; i < effectiveMatrix.length; i++) {
        const r = effectiveMatrix[i];
        const rawDate = dateIdx >= 0 ? (r[dateIdx] ?? '') : '';
        const rawPayee = payeeIdx >= 0 ? (r[payeeIdx] ?? '') : '';

        const date = parseFlexibleDate(rawDate, mapping.dateFormat);
        let amountCents: number | null = null;

        if (amountIdx >= 0 && r[amountIdx]) {
          amountCents = parseCurrencyToCents(r[amountIdx]);
        } else {
          const inflow = inflowIdx >= 0 && r[inflowIdx] ? parseCurrencyToCents(r[inflowIdx]) : 0;
          const outflow =
            outflowIdx >= 0 && r[outflowIdx] ? parseCurrencyToCents(r[outflowIdx]) : 0;
          if ((inflow ?? 0) !== 0 || (outflow ?? 0) !== 0) {
            amountCents = Math.abs(inflow ?? 0) - Math.abs(outflow ?? 0);
          }
        }

        if (amountCents !== null && mapping.invertSign) {
          amountCents = -amountCents;
        }

        if (!date || amountCents === null || amountCents === 0 || !rawPayee.trim()) {
          parseErrors.push(`Row ${i + 1 + skipRows}: could not parse date, payee, or amount.`);
          continue;
        }

        rawItems.push({
          date,
          payee: rawPayee.trim(),
          notes: null,
          amountCents,
          externalId: null,
        });
      }
    }
  }

  let existingTx: Array<{
    date: string;
    payee: string;
    amountCents: number;
    importHash: string | null;
    externalId: string | null;
  }> = [];

  if (rawItems.length > 0) {
    let minDate = rawItems[0].date;
    let maxDate = rawItems[0].date;
    const batchExternalIds = new Set<string>();

    for (const item of rawItems) {
      if (item.date < minDate) minDate = item.date;
      if (item.date > maxDate) maxDate = item.date;
      if (item.externalId) batchExternalIds.add(item.externalId);
    }

    existingTx = state.transactions.filter(
      (tx) =>
        tx.accountId === input.accountId &&
        ((tx.date >= minDate && tx.date <= maxDate) ||
          (tx.externalId !== null && batchExternalIds.has(tx.externalId))),
    );
  }

  const existingExternalIds = new Set(
    existingTx.map((t) => t.externalId).filter((v): v is string => Boolean(v)),
  );
  const existingImportHashes = new Set<string>();
  const existingTupleCounts = new Map<string, number>();

  for (const t of existingTx) {
    if (t.importHash) existingImportHashes.add(t.importHash);
    const tupleHash = computeImportHash(input.accountId, t.date, t.amountCents, t.payee);
    existingTupleCounts.set(tupleHash, (existingTupleCounts.get(tupleHash) ?? 0) + 1);
  }

  const catMap = new Map(state.categories.map((c) => [c.id, c.name]));

  const ruleResults = matchDemoRuleCandidates(
    state,
    rawItems.map((item) => ({
      payee: item.payee,
      notes: item.notes,
    })),
  );

  const recurringMatches = matchDemoImportRecurring(
    state,
    rawItems.map((item, idx) => ({
      accountId: input.accountId,
      date: item.date,
      payee: ruleResults[idx].payee,
      amountCents: item.amountCents,
    })),
  );

  const seenExternalIdsInBatch = new Set<string>();
  const rawOccurrenceInBatch = new Map<string, number>();
  const normalizedOccurrenceInBatch = new Map<string, number>();

  const rows: ImportPreviewRow[] = rawItems.map((item, idx) => {
    const ruleResult = ruleResults[idx];

    const rawBaseHash = computeImportHash(input.accountId, item.date, item.amountCents, item.payee);
    const rawOccurrence = (rawOccurrenceInBatch.get(rawBaseHash) ?? 0) + 1;
    rawOccurrenceInBatch.set(rawBaseHash, rawOccurrence);

    const normalizedBaseHash = computeImportHash(
      input.accountId,
      item.date,
      item.amountCents,
      ruleResult.payee,
    );
    const normalizedOccurrence = (normalizedOccurrenceInBatch.get(normalizedBaseHash) ?? 0) + 1;
    normalizedOccurrenceInBatch.set(normalizedBaseHash, normalizedOccurrence);

    const hash = computeImportHash(
      input.accountId,
      item.date,
      item.amountCents,
      item.payee,
      rawOccurrence,
    );
    const normalizedHash = computeImportHash(
      input.accountId,
      item.date,
      item.amountCents,
      ruleResult.payee,
      normalizedOccurrence,
    );

    const existingRawCount = existingTupleCounts.get(rawBaseHash) ?? 0;
    const existingNormCount = existingTupleCounts.get(normalizedBaseHash) ?? 0;

    let isDuplicate = false;
    let duplicateReason: string | null = null;

    if (item.externalId && existingExternalIds.has(item.externalId)) {
      isDuplicate = true;
      duplicateReason = 'Already imported (OFX ID match)';
    } else if (item.externalId && seenExternalIdsInBatch.has(item.externalId)) {
      isDuplicate = true;
      duplicateReason = 'Duplicate OFX ID in file';
    } else if (
      existingImportHashes.has(hash) ||
      existingImportHashes.has(normalizedHash) ||
      rawOccurrence <= existingRawCount ||
      normalizedOccurrence <= existingNormCount
    ) {
      isDuplicate = true;
      duplicateReason = 'Matches existing transaction';
    } else if (rawOccurrence > 1 || normalizedOccurrence > 1) {
      isDuplicate = true;
      duplicateReason = 'Possible duplicate row in file';
    }

    if (item.externalId) {
      seenExternalIdsInBatch.add(item.externalId);
    }

    const recurringMatch = recurringMatches[idx];
    const resolvedCategoryId = ruleResult.categoryId ?? recurringMatch?.categoryId ?? null;

    return {
      rowKey: `row-${idx}-${hash.slice(0, 8)}`,
      date: item.date,
      originalPayee: item.payee,
      payee: ruleResult.payee,
      notes: item.notes,
      amountCents: item.amountCents,
      categoryId: resolvedCategoryId,
      categoryName: resolvedCategoryId ? (catMap.get(resolvedCategoryId) ?? null) : null,
      isDuplicate,
      duplicateReason,
      matchedRuleId: ruleResult.matchedRuleId,
      matchedRecurringId: recurringMatch?.id ?? null,
      matchedRecurringName: recurringMatch?.name ?? null,
      importHash: hash,
      externalId: item.externalId,
    };
  });

  return {
    fileType,
    detectedHeaders,
    suggestedMapping,
    rows,
    parseErrors,
  };
}

export const importHandlers: DemoRouteHandler[] = [
  {
    method: 'GET',
    pattern: /^\/import-profiles$/,
    handle(ctx) {
      const state = ctx.store.getState();
      return [...state.importProfiles]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map(toImportProfileDetail);
    },
  },
  {
    method: 'POST',
    pattern: /^\/import-profiles$/,
    handle(ctx, req) {
      const input = ctx.parseBody(createImportProfileSchema, req.body);
      const state = ctx.store.getState();
      if (input.accountId) {
        assertAccountExists(state, input.accountId);
      }

      const created: DemoImportProfileRecord = {
        id: ctx.store.nextId('imp'),
        name: input.name,
        accountId: input.accountId ?? null,
        dateColumn: input.dateColumn,
        dateFormat: input.dateFormat,
        payeeColumn: input.payeeColumn,
        amountColumn: input.amountColumn ?? null,
        inflowColumn: input.inflowColumn ?? null,
        outflowColumn: input.outflowColumn ?? null,
        invertSign: input.invertSign,
        skipRows: input.skipRows,
      };
      state.importProfiles.push(created);
      ctx.store.save();
      return toImportProfileDetail(created);
    },
  },
  {
    method: 'PATCH',
    pattern: /^\/import-profiles\/([^/]+)$/,
    handle(ctx, req, match) {
      const id = decodeURIComponent(match[1]);
      const input = ctx.parseBody(updateImportProfileSchema, req.body);
      const state = ctx.store.getState();
      const existing = state.importProfiles.find((p) => p.id === id);
      if (!existing) {
        throw new ApiError('Import profile not found', 404);
      }

      if (input.accountId) {
        assertAccountExists(state, input.accountId);
      }

      if (input.name !== undefined) existing.name = input.name;
      if (input.accountId !== undefined) existing.accountId = input.accountId;
      if (input.dateColumn !== undefined) existing.dateColumn = input.dateColumn;
      if (input.dateFormat !== undefined) existing.dateFormat = input.dateFormat;
      if (input.payeeColumn !== undefined) existing.payeeColumn = input.payeeColumn;
      if (input.amountColumn !== undefined) existing.amountColumn = input.amountColumn;
      if (input.inflowColumn !== undefined) existing.inflowColumn = input.inflowColumn;
      if (input.outflowColumn !== undefined) existing.outflowColumn = input.outflowColumn;
      if (input.invertSign !== undefined) existing.invertSign = input.invertSign;
      if (input.skipRows !== undefined) existing.skipRows = input.skipRows;

      ctx.store.save();
      return toImportProfileDetail(existing);
    },
  },
  {
    method: 'DELETE',
    pattern: /^\/import-profiles\/([^/]+)$/,
    handle(ctx, _req, match) {
      const id = decodeURIComponent(match[1]);
      const state = ctx.store.getState();
      const existing = state.importProfiles.find((p) => p.id === id);
      if (!existing) {
        throw new ApiError('Import profile not found', 404);
      }

      state.importProfiles = state.importProfiles.filter((p) => p.id !== id);
      ctx.store.save();
      return { deleted: true as const, id };
    },
  },
  {
    method: 'POST',
    pattern: /^\/imports\/preview$/,
    handle(ctx, req) {
      const input = ctx.parseBody(importPreviewRequestSchema, req.body);
      const state = ctx.store.getState();
      return previewDemoImport(state, input);
    },
  },
  {
    method: 'POST',
    pattern: /^\/imports\/commit$/,
    handle(ctx, req) {
      const input = ctx.parseBody(importCommitRequestSchema, req.body);
      return commitDemoImport(ctx, input);
    },
  },
];

function commitDemoImport(
  ctx: DemoRouteContext,
  input: ImportCommitRequest,
): { importedCount: number } {
  const state = ctx.store.getState();
  assertAccountExists(state, input.accountId);

  const validCategoryIds = new Set(state.categories.map((c) => c.id));
  for (const row of input.rows) {
    if (row.categoryId && !validCategoryIds.has(row.categoryId)) {
      throw new ApiError('One or more referenced categories were not found', 400);
    }
  }

  const validRecurringIds = new Set(state.recurringItems.map((r) => r.id));
  for (const row of input.rows) {
    if (row.recurringItemId && !validRecurringIds.has(row.recurringItemId)) {
      throw new ApiError('One or more referenced recurring items were not found', 400);
    }
  }

  const nowIso = ctx.store.nowIso();
  const orderedRows = [...input.rows].sort((a, b) => a.date.localeCompare(b.date));

  for (const row of orderedRows) {
    const hash =
      row.importHash ??
      computeImportHash(input.accountId, row.date, row.amountCents, row.payee);

    state.transactions.push({
      id: ctx.store.nextId('tx'),
      accountId: input.accountId,
      date: row.date,
      payee: row.payee,
      notes: row.notes ?? null,
      amountCents: row.amountCents,
      categoryId: row.categoryId ?? null,
      isTransfer: false,
      transferPeerId: null,
      recurringItemId: row.recurringItemId ?? null,
      externalId: row.externalId ?? null,
      importHash: hash,
      createdAt: nowIso,
      updatedAt: nowIso,
      splits: [],
    });
  }

  reconcileDemoImportRecurring(state, orderedRows);
  ctx.store.save();

  return { importedCount: input.rows.length };
}
