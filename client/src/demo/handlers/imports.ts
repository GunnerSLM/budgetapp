import {
  advanceMatchedDueDates,
  computeImportHash,
  createImportProfileSchema,
  importCommitRequestSchema,
  importPreviewRequestSchema,
  isOfxStatement,
  previewStatement,
  updateImportProfileSchema,
  type ImportCommitRequest,
  type ImportPreviewRequest,
  type ImportPreviewResponse,
  type ImportProfileDetail,
} from '@budgetapp/shared';
import { ApiError } from '../../lib/api';
import type { DemoImportProfileRecord, DemoRouteContext, DemoRouteHandler, DemoState } from '../types';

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

function previewDemoImport(state: DemoState, input: ImportPreviewRequest): ImportPreviewResponse {
  assertAccountExists(state, input.accountId);

  if (isOfxStatement(input)) {
    throw new ApiError(
      'OFX/QFX import is not supported in Demo Mode. Please upload a CSV file or load the sample CSV.',
      400,
    );
  }

  return previewStatement(input, {
    activeRules: state.rules.filter((r) => r.isActive),
    activeRecurringItems: state.recurringItems.filter((r) => r.isActive),
    categoryNames: new Map(state.categories.map((c) => [c.id, c.name])),
    hash: deterministicHexHash,
    findExistingTransactions: ({ accountId, startDate, endDate, externalIds }) => {
      const wantedExternalIds = new Set(externalIds);
      return state.transactions.filter(
        (tx) =>
          tx.accountId === accountId &&
          ((tx.date >= startDate && tx.date <= endDate) ||
            (tx.externalId !== null && wantedExternalIds.has(tx.externalId))),
      );
    },
  });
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
      const input = ctx.parseBody(updateImportProfileSchema, req.body);
      const id = decodeURIComponent(match[1]);
      const state = ctx.store.getState();
      const existing = state.importProfiles.find((p) => p.id === id);
      if (!existing) {
        throw new ApiError('Import profile not found', 404);
      }
      if (input.accountId) {
        assertAccountExists(state, input.accountId);
      }

      Object.assign(existing, input);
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
      importHash: row.importHash ?? computeImportHash(deterministicHexHash, input.accountId, row),
      createdAt: nowIso,
      updatedAt: nowIso,
      splits: [],
    });
  }

  const advancedDueDates = advanceMatchedDueDates(state.recurringItems, orderedRows);
  for (const item of state.recurringItems) {
    item.nextDueDate = advancedDueDates.get(item.id) ?? item.nextDueDate;
  }
  ctx.store.save();

  return { importedCount: input.rows.length };
}
