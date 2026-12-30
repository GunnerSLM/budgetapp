import type { AccountWithBalance } from '@budgetapp/shared';
import type { DemoRouteHandler, DemoState } from '../types';

function computeAccountsWithBalances(
  state: DemoState,
  includeArchived: boolean,
): AccountWithBalance[] {
  const txAgg = new Map<
    string,
    { sumCents: number; lastDate: string | null; count: number }
  >();

  for (const tx of state.transactions) {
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

  return state.accounts
    .filter((acc) => includeArchived || !acc.isArchived)
    .map((acc) => {
      const agg = txAgg.get(acc.id);
      return {
        ...acc,
        balanceCents: acc.openingBalanceCents + (agg?.sumCents ?? 0),
        lastTransactionDate: agg?.lastDate ?? null,
        transactionCount: agg?.count ?? 0,
      };
    })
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
];
