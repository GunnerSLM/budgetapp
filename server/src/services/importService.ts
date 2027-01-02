import crypto from 'node:crypto';
import { and, asc, eq, gte, inArray, lte, or } from 'drizzle-orm';
import {
  matchRuleCandidates,
  readStatement,
  type CreateImportProfileInput,
  type ImportCommitRequest,
  type ImportPreviewRequest,
  type ImportPreviewResponse,
  type ImportPreviewRow,
  type ImportProfileDetail,
  type UpdateImportProfileInput,
} from '@budgetapp/shared';
import { accounts, categories, importProfiles, recurringItems, transactions } from '../db/schema.js';
import { DomainError } from '../lib/domainError.js';
import { hasPatchValues } from '../lib/http.js';
import type { MemberWorkspace } from './memberWorkspace.js';
import { listActiveRules } from './ruleEngine.js';
import { matchImportCandidates, reconcileImport } from './recurringService.js';

interface DeleteImportProfileResult {
  deleted: true;
  id: string;
}

type ImportProfileRecord = typeof importProfiles.$inferSelect;

function toImportProfileDetail(row: ImportProfileRecord): ImportProfileDetail {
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

function assertAccountExists(workspace: MemberWorkspace, accountId: string): void {
  if (!workspace.findById(accounts, accountId)) {
    throw new DomainError('NOT_FOUND', 'Account not found');
  }
}

export function listImportProfiles(workspace: MemberWorkspace): ImportProfileDetail[] {
  const rows = workspace.findAll(importProfiles, {
    orderBy: [asc(importProfiles.name)],
  });
  return rows.map(toImportProfileDetail);
}

export function createImportProfile(
  workspace: MemberWorkspace,
  input: CreateImportProfileInput,
): ImportProfileDetail {
  if (input.accountId) {
    assertAccountExists(workspace, input.accountId);
  }

  const inserted = workspace.insert(importProfiles, {
    id: crypto.randomUUID(),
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
  });

  return toImportProfileDetail(inserted);
}

export function updateImportProfile(
  workspace: MemberWorkspace,
  id: string,
  input: UpdateImportProfileInput,
): ImportProfileDetail {
  const existing = workspace.findById(importProfiles, id);
  if (!existing) {
    throw new DomainError('NOT_FOUND', 'Import profile not found');
  }

  if (!hasPatchValues(input)) {
    return toImportProfileDetail(existing);
  }

  if (input.accountId) {
    assertAccountExists(workspace, input.accountId);
  }

  const updated = workspace.updateById(importProfiles, id, input)!;
  return toImportProfileDetail(updated);
}

export function deleteImportProfile(
  workspace: MemberWorkspace,
  id: string,
): DeleteImportProfileResult {
  const existing = workspace.findById(importProfiles, id);
  if (!existing) {
    throw new DomainError('NOT_FOUND', 'Import profile not found');
  }

  workspace.deleteById(importProfiles, id);
  return { deleted: true, id };
}

function normalizePayee(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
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
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function previewImport(
  workspace: MemberWorkspace,
  input: ImportPreviewRequest,
): ImportPreviewResponse {
  assertAccountExists(workspace, input.accountId);

  const reading = readStatement(input);
  const { fileType, detectedHeaders, suggestedMapping, parseErrors } = reading;
  const rawItems =
    fileType === 'ofx'
      ? reading.items
      : reading.items.map((item) => ({ ...item, externalId: null }));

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

    existingTx = workspace.findAll(transactions, {
      where: and(eq(transactions.accountId, input.accountId), scopeCondition),
    });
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

  const catMap = workspace.getCategoryNameMap();

  // Apply auto-categorization rules first so deduplication checks both raw and rule-renamed payees
  // and recurring matching uses the rule-normalized payee.
  const ruleResults = matchRuleCandidates(
    listActiveRules(workspace),
    rawItems.map((item) => ({
      payee: item.payee,
      notes: item.notes,
    })),
  );

  const recurringMatches = matchImportCandidates(
    workspace,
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

    // Check recurring bill/income match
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

export function commitImport(
  workspace: MemberWorkspace,
  input: ImportCommitRequest,
): { importedCount: number } {
  assertAccountExists(workspace, input.accountId);

  const catIds = input.rows
    .map((r) => r.categoryId)
    .filter((v): v is string => Boolean(v));
  if (!workspace.allExist(categories, catIds)) {
    throw new DomainError('VALIDATION', 'One or more referenced categories were not found');
  }

  const recIds = input.rows
    .map((r) => r.recurringItemId)
    .filter((v): v is string => Boolean(v));
  if (!workspace.allExist(recurringItems, recIds)) {
    throw new DomainError('VALIDATION', 'One or more referenced recurring items were not found');
  }

  const now = new Date().toISOString();

  // Process rows in chronological order so recurring nextDueDate advances deterministically
  // even when the uploaded bank statement is in reverse-chronological order.
  const orderedRows = [...input.rows].sort((a, b) => a.date.localeCompare(b.date));

  workspace.transaction((tx) => {
    for (const row of orderedRows) {
      const hash =
        row.importHash ??
        computeImportHash(input.accountId, row.date, row.amountCents, row.payee);

      tx.insert(transactions, {
        id: crypto.randomUUID(),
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
      });
    }

    reconcileImport(tx, orderedRows);
  });

  return { importedCount: input.rows.length };
}
