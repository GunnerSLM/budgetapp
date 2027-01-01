import { centsToInputString } from './money.js';
import type { TransactionDetail } from './schemas.js';

export const TRANSACTION_EXPORT_MAX_ROWS = 10_000;

const CSV_HEADER = ['Date', 'Account', 'Payee', 'Category', 'Amount', 'Type', 'Notes'] as const;

function escapeCsvCell(val: string): string {
  if (/[",\r\n]/.test(val)) {
    return `"${val.replace(/"/g, '""')}"`;
  }
  return val;
}

export function buildTransactionsCsvFilename(month?: string): string {
  const validMonth = month && /^\d{4}-\d{2}$/.test(month) ? month : '';
  return `budgetapp-transactions${validMonth ? `-${validMonth}` : ''}.csv`;
}

export function serializeTransactionsCsv(rows: readonly TransactionDetail[]): string {
  const lines = [
    CSV_HEADER.join(','),
    ...rows.map((tx) => {
      const category = tx.isTransfer
        ? `Transfer${tx.transferPeerAccountName ? ` (${tx.transferPeerAccountName})` : ''}`
        : tx.splits.length >= 2
          ? tx.splits
              .map((s) => `${s.categoryName ?? 'Split'}: ${centsToInputString(s.amountCents)}`)
              .join('; ')
          : tx.categoryName ?? 'Uncategorized';
      const type = tx.isTransfer ? 'Transfer' : tx.amountCents > 0 ? 'Income' : 'Expense';
      return [
        tx.date,
        tx.accountName ?? '',
        tx.payee,
        category,
        centsToInputString(tx.amountCents),
        type,
        tx.notes ?? '',
      ]
        .map(escapeCsvCell)
        .join(',');
    }),
  ];
  return lines.join('\r\n');
}
