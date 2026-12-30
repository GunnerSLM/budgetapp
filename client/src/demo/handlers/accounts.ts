import {
  createAccountSchema,
  updateAccountSchema,
  type AccountWithBalance,
} from '@budgetapp/shared';
import { ApiError } from '../../lib/api';
import type { DemoAccountRecord, DemoRouteHandler, DemoState } from '../types';

interface AccountTxAgg {
  sumCents: number;
  lastDate: string | null;
  count: number;
}

function aggregateAccountTransactions(
  state: DemoState,
  accountId?: string,
): Map<string, AccountTxAgg> {
  const txAgg = new Map<string, AccountTxAgg>();

  for (const tx of state.transactions) {
    if (accountId !== undefined && tx.accountId !== accountId) continue;
    const entry = txAgg.get(tx.accountId);
    if (entry) {
      entry.sumCents += tx.amountCents;
      entry.count += 1;
      if (!entry.lastDate || tx.date > entry.lastDate) {
        entry.lastDate = tx.date;
      }
    } else {
      txAgg.set(tx.accountId, {
        sumCents: tx.amountCents,
        lastDate: tx.date,
        count: 1,
      });
    }
  }

  return txAgg;
}

function toAccountWithBalance(
  acc: DemoAccountRecord,
  agg: AccountTxAgg | undefined,
): AccountWithBalance {
  return {
    ...acc,
    balanceCents: acc.openingBalanceCents + (agg?.sumCents ?? 0),
    lastTransactionDate: agg?.lastDate ?? null,
    transactionCount: agg?.count ?? 0,
  };
}

function computeAccountWithBalance(
  state: DemoState,
  acc: DemoAccountRecord,
): AccountWithBalance {
  return toAccountWithBalance(acc, aggregateAccountTransactions(state, acc.id).get(acc.id));
}

function computeAccountsWithBalances(
  state: DemoState,
  includeArchived: boolean,
): AccountWithBalance[] {
  const txAgg = aggregateAccountTransactions(state);

  return state.accounts
    .filter((acc) => includeArchived || !acc.isArchived)
    .map((acc) => toAccountWithBalance(acc, txAgg.get(acc.id)))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export const accountHandlers: DemoRouteHandler[] = [
  {
    method: 'GET',
    pattern: /^\/accounts$/,
    handle(ctx, req) {
      const includeArchived = req.query.get('includeArchived') === 'true';
      return computeAccountsWithBalances(ctx.store.getState(), includeArchived);
    },
  },
  {
    method: 'POST',
    pattern: /^\/accounts$/,
    handle(ctx, req) {
      const input = ctx.parseBody(createAccountSchema, req.body);
      const state = ctx.store.getState();
      const account: DemoAccountRecord = {
        id: ctx.store.nextId('acc'),
        name: input.name,
        type: input.type,
        openingBalanceCents: input.openingBalanceCents,
        openingBalanceDate: input.openingBalanceDate,
        isArchived: false,
        createdAt: ctx.store.nowIso(),
      };
      state.accounts.push(account);
      ctx.store.save();
      return computeAccountWithBalance(state, account);
    },
  },
  {
    method: 'PATCH',
    pattern: /^\/accounts\/([^/]+)$/,
    handle(ctx, req, match) {
      const id = decodeURIComponent(match[1]);
      const input = ctx.parseBody(updateAccountSchema, req.body);
      const state = ctx.store.getState();
      const account = state.accounts.find((a) => a.id === id);
      if (!account) {
        throw new ApiError('Account not found', 404);
      }

      if (input.name !== undefined) account.name = input.name;
      if (input.type !== undefined) account.type = input.type;
      if (input.openingBalanceCents !== undefined) {
        account.openingBalanceCents = input.openingBalanceCents;
      }
      if (input.openingBalanceDate !== undefined) {
        account.openingBalanceDate = input.openingBalanceDate;
      }
      if (input.isArchived !== undefined) account.isArchived = input.isArchived;

      ctx.store.save();
      return computeAccountWithBalance(state, account);
    },
  },
  {
    method: 'DELETE',
    pattern: /^\/accounts\/([^/]+)$/,
    handle(ctx, _req, match) {
      const id = decodeURIComponent(match[1]);
      const state = ctx.store.getState();
      const idx = state.accounts.findIndex((a) => a.id === id);
      if (idx === -1) {
        throw new ApiError('Account not found', 404);
      }

      // Collect transfer peers in surviving accounts before removing this account's transactions
      const removedTxIds = new Set<string>();
      const peerIdsToConvert = new Set<string>();
      for (const tx of state.transactions) {
        if (tx.accountId === id) {
          removedTxIds.add(tx.id);
          if (tx.isTransfer && tx.transferPeerId) {
            peerIdsToConvert.add(tx.transferPeerId);
          }
        }
      }

      const removedRecurringIds = new Set<string>();
      state.recurringItems = state.recurringItems.filter((item) => {
        if (item.accountId === id) {
          removedRecurringIds.add(item.id);
          return false;
        }
        return true;
      });

      state.transactions = state.transactions.filter((tx) => {
        if (tx.accountId === id) return false;
        if (
          peerIdsToConvert.has(tx.id) ||
          (tx.transferPeerId !== null && removedTxIds.has(tx.transferPeerId))
        ) {
          tx.isTransfer = false;
          tx.transferPeerId = null;
        }
        if (tx.recurringItemId && removedRecurringIds.has(tx.recurringItemId)) {
          tx.recurringItemId = null;
        }
        return true;
      });

      for (const profile of state.importProfiles) {
        if (profile.accountId === id) {
          profile.accountId = null;
        }
      }

      state.accounts.splice(idx, 1);
      ctx.store.save();
      return { deleted: true, id };
    },
  },
];
