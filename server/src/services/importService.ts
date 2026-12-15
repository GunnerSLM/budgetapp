import crypto from 'node:crypto';
import { and, eq, gte, inArray, lte, or } from 'drizzle-orm';
import {
  isValidIsoDate,
  parseCurrencyToCents,
  type CsvColumnMapping,
  type ImportCommitRequest,
  type ImportPreviewRequest,
  type ImportPreviewResponse,
  type ImportPreviewRow,
} from '@budgetapp/shared';
import type { AppDatabase } from '../db/index.js';
import { categories, recurringItems, transactions } from '../db/schema.js';
import { applyRulesToCandidate, getActiveRulesOrdered } from './ruleEngine.js';
import {
  advanceDueDate,
  daysBetween,
  findMatchingRecurringItem,
  recurringMatchWindowDays,
} from './recurringService.js';

export function normalizePayee(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function computeImportHash(
  accountId: string,
  date: string,
  amountCents: number,
  payee: string,
  occurrence = 1,
): string {
  const base = `${accountId}|${date}|${amountCents}|${normalizePayee(payee)}`;
  const input = occurrence > 1 ? `${base}|#${occurrence}` : base;
  return crypto.createHash('sha256').update(input).digest('hex');
}

/**
 * RFC-4180 compliant CSV parser supporting quoted fields and escaped quotes.
 */
export function parseCsvMatrix(content: string): string[][] {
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

export function parseFlexibleDate(raw: string, format = 'auto'): string | null {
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

export function suggestCsvMapping(headers: string[]): CsvColumnMapping | null {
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

/**
 * Parses OFX/QFX 1.x (SGML) and 2.x (XML) <STMTTRN> blocks.
 */
export function parseOfxTransactions(content: string): {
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

export function previewImport(
  db: AppDatabase,
  memberId: string,
  input: ImportPreviewRequest,
): ImportPreviewResponse {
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

  // Scope existing transaction lookup for deduplication to the imported date range
  // (plus any matching externalIds) instead of scanning the entire transaction history.
  let existingTx: {
    date: string;
    payee: string;
    amountCents: number;
    importHash: string | null;
    externalId: string | null;
  }[] = [];

  if (rawItems.length > 0) {
    let minDate = rawItems[0].date;
    let maxDate = rawItems[0].date;
    const batchExternalIds: string[] = [];

    for (const item of rawItems) {
      if (item.date < minDate) minDate = item.date;
      if (item.date > maxDate) maxDate = item.date;
      if (item.externalId) batchExternalIds.push(item.externalId);
    }

    const dateRangeCondition = and(
      gte(transactions.date, minDate),
      lte(transactions.date, maxDate),
    );
    const scopeCondition =
      batchExternalIds.length > 0
        ? or(dateRangeCondition, inArray(transactions.externalId, batchExternalIds))
        : dateRangeCondition;

    existingTx = db
      .select({
        date: transactions.date,
        payee: transactions.payee,
        amountCents: transactions.amountCents,
        importHash: transactions.importHash,
        externalId: transactions.externalId,
      })
      .from(transactions)
      .where(
        and(
          eq(transactions.memberId, memberId),
          eq(transactions.accountId, input.accountId),
          scopeCondition,
        ),
      )
      .all();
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

  const activeRules = getActiveRulesOrdered(db, memberId);
  const activeRecurring = db
    .select()
    .from(recurringItems)
    .where(and(eq(recurringItems.memberId, memberId), eq(recurringItems.isActive, true)))
    .all();
  const catMap = new Map(
    db
      .select({ id: categories.id, name: categories.name })
      .from(categories)
      .where(eq(categories.memberId, memberId))
      .all()
      .map((c) => [c.id, c.name]),
  );

  const seenExternalIdsInBatch = new Set<string>();
  const rawOccurrenceInBatch = new Map<string, number>();
  const normalizedOccurrenceInBatch = new Map<string, number>();

  const rows: ImportPreviewRow[] = rawItems.map((item, idx) => {
    // Apply auto-categorization rules first so deduplication checks both raw and rule-renamed payees
    const ruleResult = applyRulesToCandidate(activeRules, {
      payee: item.payee,
      notes: item.notes,
    });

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

    // Check recurring bill/income match
    const recurringMatch = findMatchingRecurringItem(activeRecurring, {
      accountId: input.accountId,
      date: item.date,
      payee: ruleResult.payee,
      amountCents: item.amountCents,
    });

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

export function commitImport(
  db: AppDatabase,
  memberId: string,
  input: ImportCommitRequest,
): { importedCount: number } {
  const now = new Date().toISOString();

  // Process rows in chronological order so recurring nextDueDate advances deterministically
  // even when the uploaded bank statement is in reverse-chronological order.
  const orderedRows = [...input.rows].sort((a, b) => a.date.localeCompare(b.date));

  db.transaction((tx) => {
    for (const row of orderedRows) {
      const hash =
        row.importHash ??
        computeImportHash(input.accountId, row.date, row.amountCents, row.payee);

      tx.insert(transactions)
        .values({
          id: crypto.randomUUID(),
          memberId,
          accountId: input.accountId,
          date: row.date,
          payee: row.payee,
          notes: row.notes ?? null,
          amountCents: row.amountCents,
          categoryId: row.categoryId ?? null,
          isTransfer: false,
          transferPeerId: null,
          recurringItemId: row.recurringItemId ?? null,
          importHash: hash,
          externalId: row.externalId ?? null,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      // Advance recurring item's nextDueDate only when the imported row falls within the current due window
      if (row.recurringItemId) {
        const rec = tx
          .select()
          .from(recurringItems)
          .where(
            and(eq(recurringItems.id, row.recurringItemId), eq(recurringItems.memberId, memberId)),
          )
          .get();
        if (rec) {
          const windowDays = recurringMatchWindowDays(rec.cadence);
          if (daysBetween(rec.nextDueDate, row.date) <= windowDays) {
            tx.update(recurringItems)
              .set({ nextDueDate: advanceDueDate(rec.nextDueDate, rec.cadence) })
              .where(and(eq(recurringItems.id, rec.id), eq(recurringItems.memberId, memberId)))
              .run();
          }
        }
      }
    }
  });

  return { importedCount: input.rows.length };
}
