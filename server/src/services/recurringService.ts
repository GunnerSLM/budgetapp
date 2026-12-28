import crypto from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import type {
  CreateRecurringInput,
  LogRecurringInput,
  RecurringCadence,
  RecurringItemDetail,
  TransactionDetail,
  UpdateRecurringInput,
} from '@budgetapp/shared';
import { accounts, categories, recurringItems, transactions } from '../db/schema.js';
import { hasPatchValues } from '../lib/http.js';
import type { MemberWorkspace } from './memberWorkspace.js';
import { hydrateTransactions } from './ledgerService.js';

type RecurringRecord = typeof recurringItems.$inferSelect;

export type RecurringErrorCode = 'NOT_FOUND';

export class RecurringError extends Error {
  constructor(
    public readonly code: RecurringErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'RecurringError';
  }
}

export function recurringErrorStatus(error: RecurringError): 404 {
  switch (error.code) {
    case 'NOT_FOUND':
      return 404;
  }
}

export interface DeleteRecurringItemResult {
  deleted: true;
  id: string;
}

export interface LogOccurrenceResult {
  transaction: TransactionDetail;
  recurringItem: RecurringItemDetail;
}

export interface ImportRecurringCandidate {
  accountId: string;
  date: string;
  payee: string;
  amountCents: number;
}

export interface RecurringImportMatch {
  id: string;
  name: string;
  categoryId: string;
}

export interface ReconcileImportRow {
  date: string;
  recurringItemId?: string | null;
}

function advanceDueDate(isoDate: string, cadence: RecurringCadence): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;

  if (cadence === 'weekly' || cadence === 'biweekly') {
    const dt = new Date(Date.UTC(y, m - 1, d));
    dt.setUTCDate(dt.getUTCDate() + (cadence === 'weekly' ? 7 : 14));
    return dt.toISOString().slice(0, 10);
  }

  const monthsToAdd = cadence === 'monthly' ? 1 : cadence === 'quarterly' ? 3 : 12;
  const targetMonthIndex = m - 1 + monthsToAdd;
  const targetYear = y + Math.floor(targetMonthIndex / 12);
  const normalizedMonth = ((targetMonthIndex % 12) + 12) % 12;
  const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, normalizedMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(d, lastDayOfTargetMonth);

  return `${targetYear}-${String(normalizedMonth + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

function daysBetween(isoA: string, isoB: string): number {
  const a = Date.parse(`${isoA}T00:00:00Z`);
  const b = Date.parse(`${isoB}T00:00:00Z`);
  return Math.round(Math.abs(a - b) / 86_400_000);
}

/**
 * Maximum number of days around `nextDueDate` within which an imported
 * transaction is considered to satisfy that recurring occurrence.
 */
function recurringMatchWindowDays(cadence: RecurringCadence): number {
  switch (cadence) {
    case 'weekly':
      return 3;
    case 'biweekly':
      return 6;
    default:
      return 10;
  }
}

function findMatchingRecurringItem(
  items: RecurringRecord[],
  candidate: ImportRecurringCandidate,
): RecurringRecord | null {
  const payeeLower = candidate.payee.toLowerCase();

  for (const item of items) {
    if (!item.isActive) continue;
    // Enforce account match when recurring item is bound to an account
    if (item.accountId && item.accountId !== candidate.accountId) continue;
    // Same direction (both expense or both income)
    if (Math.sign(item.amountCents) !== Math.sign(candidate.amountCents)) continue;

    const patternLower = item.payeePattern.trim().toLowerCase();
    if (!patternLower || !payeeLower.includes(patternLower)) continue;

    // Require BOTH date proximity AND close amount (<= 15% diff) so historical
    // multi-month imports don't falsely match bills months away from nextDueDate.
    const diffDays = daysBetween(item.nextDueDate, candidate.date);
    const windowDays = recurringMatchWindowDays(item.cadence);
    const amountRatio =
      Math.abs(item.amountCents) > 0
        ? Math.abs(Math.abs(candidate.amountCents) - Math.abs(item.amountCents)) /
          Math.abs(item.amountCents)
        : 0;

    if (diffDays <= windowDays && amountRatio <= 0.15) {
      return item;
    }
  }

  return null;
}

function hydrateRecurringItems(
  workspace: MemberWorkspace,
  rows: RecurringRecord[],
): RecurringItemDetail[] {
  if (rows.length === 0) return [];
  const accountMap = workspace.getAccountNameMap();
  const catMap = workspace.getCategoryNameMap();

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    payeePattern: r.payeePattern,
    accountId: r.accountId,
    accountName: accountMap.get(r.accountId) ?? null,
    categoryId: r.categoryId,
    categoryName: catMap.get(r.categoryId) ?? null,
    amountCents: r.amountCents,
    cadence: r.cadence,
    nextDueDate: r.nextDueDate,
    isActive: r.isActive,
  }));
}

export function listRecurringItems(workspace: MemberWorkspace): RecurringItemDetail[] {
  const rows = workspace.findAll(recurringItems, {
    orderBy: [asc(recurringItems.nextDueDate), asc(recurringItems.name)],
  });
  return hydrateRecurringItems(workspace, rows);
}

export function createRecurringItem(
  workspace: MemberWorkspace,
  input: CreateRecurringInput,
): RecurringItemDetail {
  if (!workspace.findById(accounts, input.accountId)) {
    throw new RecurringError('NOT_FOUND', 'Account not found');
  }
  if (!workspace.findById(categories, input.categoryId)) {
    throw new RecurringError('NOT_FOUND', 'Category not found');
  }

  const inserted = workspace.insert(recurringItems, {
    id: crypto.randomUUID(),
    name: input.name,
    payeePattern: input.payeePattern,
    accountId: input.accountId,
    categoryId: input.categoryId,
    amountCents: input.amountCents,
    cadence: input.cadence,
    nextDueDate: input.nextDueDate,
    isActive: input.isActive,
  });

  return hydrateRecurringItems(workspace, [inserted])[0];
}

export function updateRecurringItem(
  workspace: MemberWorkspace,
  id: string,
  input: UpdateRecurringInput,
): RecurringItemDetail {
  const existing = workspace.findById(recurringItems, id);
  if (!existing) {
    throw new RecurringError('NOT_FOUND', 'Recurring item not found');
  }

  if (!hasPatchValues(input)) {
    return hydrateRecurringItems(workspace, [existing])[0];
  }

  if (input.accountId !== undefined && !workspace.findById(accounts, input.accountId)) {
    throw new RecurringError('NOT_FOUND', 'Account not found');
  }

  if (input.categoryId !== undefined && !workspace.findById(categories, input.categoryId)) {
    throw new RecurringError('NOT_FOUND', 'Category not found');
  }

  const updated = workspace.updateById(recurringItems, id, input)!;
  return hydrateRecurringItems(workspace, [updated])[0];
}

export function deleteRecurringItem(
  workspace: MemberWorkspace,
  id: string,
): DeleteRecurringItemResult {
  const existing = workspace.findById(recurringItems, id);
  if (!existing) {
    throw new RecurringError('NOT_FOUND', 'Recurring item not found');
  }

  workspace.deleteById(recurringItems, id);
  return { deleted: true, id };
}

/**
 * Atomically logs a recurring occurrence to the ledger and advances the item's `nextDueDate`.
 */
export function logOccurrence(
  workspace: MemberWorkspace,
  recurringItemId: string,
  overrides: LogRecurringInput = {},
): LogOccurrenceResult {
  const existing = workspace.findById(recurringItems, recurringItemId);
  if (!existing) {
    throw new RecurringError('NOT_FOUND', 'Recurring item not found');
  }

  const txDate = overrides.date ?? existing.nextDueDate;
  const txAmount = overrides.amountCents ?? existing.amountCents;
  const txNotes = overrides.notes ?? null;
  const nextDue = advanceDueDate(existing.nextDueDate, existing.cadence);
  const now = new Date().toISOString();
  const txId = crypto.randomUUID();

  workspace.transaction((tx) => {
    tx.insert(transactions, {
      id: txId,
      accountId: existing.accountId,
      date: txDate,
      payee: existing.name,
      notes: txNotes,
      amountCents: txAmount,
      categoryId: existing.categoryId,
      isTransfer: false,
      transferPeerId: null,
      recurringItemId: existing.id,
      createdAt: now,
      updatedAt: now,
    });

    tx.updateById(recurringItems, existing.id, { nextDueDate: nextDue });
  });

  const createdTx = workspace.findById(transactions, txId)!;
  const updatedRecurring = workspace.findById(recurringItems, existing.id)!;

  return {
    transaction: hydrateTransactions(workspace, [createdTx])[0],
    recurringItem: hydrateRecurringItems(workspace, [updatedRecurring])[0],
  };
}

/**
 * Dry-run import matching against the Member's active recurring items (zero DB writes).
 */
export function matchImportCandidates(
  workspace: MemberWorkspace,
  candidates: ImportRecurringCandidate[],
): (RecurringImportMatch | null)[] {
  if (candidates.length === 0) return [];

  const activeRecurring = workspace.findAll(recurringItems, {
    where: eq(recurringItems.isActive, true),
  });

  return candidates.map((candidate) => {
    const match = findMatchingRecurringItem(activeRecurring, candidate);
    return match ? { id: match.id, name: match.name, categoryId: match.categoryId } : null;
  });
}

/**
 * Advances `nextDueDate` chronologically for imported rows linked to recurring items
 * when each row falls within the item's current due window.
 *
 * Call inside the caller's `workspace.transaction(...)` so transaction inserts and
 * recurring due-date updates commit atomically.
 */
export function reconcileImport(workspace: MemberWorkspace, rows: ReconcileImportRow[]): void {
  const linkedRows = rows
    .filter((row): row is { date: string; recurringItemId: string } => Boolean(row.recurringItemId))
    .sort((a, b) => a.date.localeCompare(b.date));

  for (const row of linkedRows) {
    const rec = workspace.findById(recurringItems, row.recurringItemId);
    if (!rec) continue;

    const windowDays = recurringMatchWindowDays(rec.cadence);
    if (daysBetween(rec.nextDueDate, row.date) <= windowDays) {
      workspace.updateById(recurringItems, rec.id, {
        nextDueDate: advanceDueDate(rec.nextDueDate, rec.cadence),
      });
    }
  }
}

/**
 * Returns hydrated active recurring items due on or before the end of `month`
 * (including overdue items), ordered by due date then name.
 */
export function listUpcoming(workspace: MemberWorkspace, month: string): RecurringItemDetail[] {
  const allActive = workspace.findAll(recurringItems, {
    where: eq(recurringItems.isActive, true),
    orderBy: [asc(recurringItems.nextDueDate), asc(recurringItems.name)],
  });

  const monthEnd = `${month}-31`;
  const relevant = allActive.filter((r) => r.nextDueDate <= monthEnd);
  return hydrateRecurringItems(workspace, relevant);
}
