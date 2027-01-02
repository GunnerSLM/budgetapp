import { findMatchingRecurringItem, type MatchableRecurringItem } from './recurringMatching.js';
import { matchRuleCandidates, type MatchableRule } from './ruleMatching.js';
import type { ImportPreviewRequest, ImportPreviewResponse } from './schemas.js';
import { readStatement } from './statementReader.js';

interface ExistingTransactionLookup {
  accountId: string;
  startDate: string;
  endDate: string;
  externalIds: string[];
}

interface ExistingTransaction {
  date: string;
  payee: string;
  amountCents: number;
  importHash: string | null;
  externalId: string | null;
}

export interface StatementImportContext {
  activeRules: readonly MatchableRule[];
  activeRecurringItems: readonly MatchableRecurringItem[];
  categoryNames: ReadonlyMap<string, string>;
  /**
   * Returns the Account's transactions dated within the inclusive range, plus those with
   * any of the external IDs on any date. Called at most once per preview.
   */
  findExistingTransactions(lookup: ExistingTransactionLookup): readonly ExistingTransaction[];
  /** Hashes the text built by `computeImportHash`. Output is stored, so it must stay stable. */
  hash(text: string): string;
}

/** Builds the stored deduplication hash. Changing its text orphans every saved `importHash`. */
export function computeImportHash(
  hash: StatementImportContext['hash'],
  accountId: string,
  transaction: Pick<ExistingTransaction, 'date' | 'amountCents' | 'payee'>,
  occurrence = 1,
): string {
  const { date, amountCents, payee } = transaction;
  const normalizedPayee = payee.trim().toLowerCase().replace(/\s+/g, ' ');
  const base = `${accountId}|${date}|${amountCents}|${normalizedPayee}`;
  return hash(occurrence > 1 ? `${base}|#${occurrence}` : base);
}

function increment(counts: Map<string, number>, key: string): number {
  const count = (counts.get(key) ?? 0) + 1;
  counts.set(key, count);
  return count;
}

/** Interprets a bank statement as a dry-run preview against the Member's existing data. */
export function previewStatement(
  request: ImportPreviewRequest,
  context: StatementImportContext,
): ImportPreviewResponse {
  const { accountId } = request;
  const { items, ...reading } = readStatement(request);
  if (items.length === 0) return { ...reading, rows: [] };

  let startDate = items[0].date;
  let endDate = items[0].date;
  const externalIds = new Set<string>();
  for (const item of items) {
    if (item.date < startDate) startDate = item.date;
    if (item.date > endDate) endDate = item.date;
    if (item.externalId) externalIds.add(item.externalId);
  }

  const existingExternalIds = new Set<string>();
  const existingImportHashes = new Set<string>();
  const existingCounts = new Map<string, number>();
  for (const transaction of context.findExistingTransactions({
    accountId,
    startDate,
    endDate,
    externalIds: [...externalIds],
  })) {
    if (transaction.externalId) existingExternalIds.add(transaction.externalId);
    if (transaction.importHash) existingImportHashes.add(transaction.importHash);
    increment(existingCounts, computeImportHash(context.hash, accountId, transaction));
  }

  // Rules run first so that duplicate detection and recurring matching see the renamed payee.
  const ruleResults = matchRuleCandidates(context.activeRules, items);
  const seenExternalIds = new Set<string>();
  const originalCounts = new Map<string, number>();
  const renamedCounts = new Map<string, number>();

  /** Records one payee variant of a row in `counts` and compares it with the ledger and earlier rows. */
  const countOccurrence = (item: (typeof items)[number], payee: string, counts: Map<string, number>) => {
    const transaction = { ...item, payee };
    const baseHash = computeImportHash(context.hash, accountId, transaction);
    const occurrence = increment(counts, baseHash);
    const importHash =
      occurrence === 1
        ? baseHash
        : computeImportHash(context.hash, accountId, transaction, occurrence);
    return {
      importHash,
      isInLedger:
        existingImportHashes.has(importHash) ||
        occurrence <= (existingCounts.get(baseHash) ?? 0),
      isRepeated: occurrence > 1,
    };
  };

  const rows = items.map((item, idx) => {
    const { payee, categoryId: ruleCategoryId, matchedRuleId } = ruleResults[idx];
    const original = countOccurrence(item, item.payee, originalCounts);
    const renamed = countOccurrence(item, payee, renamedCounts);

    let duplicateReason: string | null = null;
    if (item.externalId && existingExternalIds.has(item.externalId)) {
      duplicateReason = 'Already imported (external ID match)';
    } else if (item.externalId && seenExternalIds.has(item.externalId)) {
      duplicateReason = 'Duplicate external ID in file';
    } else if (original.isInLedger || renamed.isInLedger) {
      duplicateReason = 'Matches existing transaction';
    } else if (original.isRepeated || renamed.isRepeated) {
      duplicateReason = 'Possible duplicate row in file';
    }
    if (item.externalId) seenExternalIds.add(item.externalId);

    const recurringItem = findMatchingRecurringItem(context.activeRecurringItems, {
      accountId,
      date: item.date,
      payee,
      amountCents: item.amountCents,
    });
    const categoryId = ruleCategoryId ?? recurringItem?.categoryId ?? null;

    return {
      rowKey: `row-${idx}-${original.importHash.slice(0, 8)}`,
      date: item.date,
      originalPayee: item.payee,
      payee,
      notes: item.notes,
      amountCents: item.amountCents,
      categoryId,
      categoryName: categoryId ? (context.categoryNames.get(categoryId) ?? null) : null,
      isDuplicate: duplicateReason !== null,
      duplicateReason,
      matchedRuleId,
      matchedRecurringId: recurringItem?.id ?? null,
      matchedRecurringName: recurringItem?.name ?? null,
      importHash: original.importHash,
      externalId: item.externalId,
    };
  });

  return { ...reading, rows };
}
