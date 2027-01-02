import crypto from 'node:crypto';
import { and, asc, eq, gte, lte, or, sql } from 'drizzle-orm';
import {
  computeImportHash,
  previewStatement,
  type CreateImportProfileInput,
  type ImportCommitRequest,
  type ImportPreviewRequest,
  type ImportPreviewResponse,
  type ImportProfileDetail,
  type UpdateImportProfileInput,
} from '@budgetapp/shared';
import { accounts, categories, importProfiles, recurringItems, transactions } from '../db/schema.js';
import { DomainError } from '../lib/domainError.js';
import { hasPatchValues } from '../lib/http.js';
import type { MemberWorkspace } from './memberWorkspace.js';
import { listActiveRules } from './ruleEngine.js';
import { reconcileImport } from './recurringService.js';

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

function sha256Hex(text: string): string {
  return crypto.createHash('sha256').update(text).digest('hex');
}

export function previewImport(
  workspace: MemberWorkspace,
  input: ImportPreviewRequest,
): ImportPreviewResponse {
  assertAccountExists(workspace, input.accountId);

  return previewStatement(input, {
    activeRules: listActiveRules(workspace),
    activeRecurringItems: workspace.findAll(recurringItems, {
      where: eq(recurringItems.isActive, true),
    }),
    categoryNames: workspace.getCategoryNameMap(),
    hash: sha256Hex,
    findExistingTransactions: ({ accountId, startDate, endDate, externalIds }) =>
      workspace.findAll(transactions, {
        where: and(
          eq(transactions.accountId, accountId),
          or(
            and(gte(transactions.date, startDate), lte(transactions.date, endDate)),
            // One JSON parameter, because a large statement can exceed SQLite's bound variable limit
            sql`${transactions.externalId} IN (SELECT value FROM json_each(${JSON.stringify(externalIds)}))`,
          ),
        ),
      }),
  });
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
        importHash: row.importHash ?? computeImportHash(sha256Hex, input.accountId, row),
        externalId: row.externalId ?? null,
        createdAt: now,
        updatedAt: now,
      });
    }

    reconcileImport(tx, orderedRows);
  });

  return { importedCount: input.rows.length };
}
