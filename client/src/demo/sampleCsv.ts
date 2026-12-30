import { clampIsoDate, formatLocalYearMonth } from './dates';

export interface DemoSampleCsv {
  fileName: string;
  recommendedAccountId: string;
  content: string;
}

/**
 * Generates a realistic checking-account CSV anchored to `now` so visitors in demo mode
 * can test duplicate detection, auto-categorization rules, recurring reminder matching,
 * and new transaction import in one click.
 */
export function buildDemoSampleCsv(now: Date = new Date()): DemoSampleCsv {
  const anchorMonth = formatLocalYearMonth(now);
  const rows = [
    'Date,Description,Amount',
    // Matches seeded rent transaction on Primary Checking -> flagged as duplicate
    `${clampIsoDate(anchorMonth, 1)},Oakridge Apartments,-1850.00`,
    // Matches seeded recurring paycheck (Northstar Labs Payroll) on Primary Checking
    `${clampIsoDate(anchorMonth, 15)},NORTHSTAR LABS PAYROLL,2900.00`,
    // Matches seeded Trader Joe's rule -> renamed & categorized as Groceries
    `${clampIsoDate(anchorMonth, 16)},"TRADER JOE'S #142 SAN FRANCISCO",-94.60`,
    // Matches seeded Blue Bottle rule -> renamed & categorized as Coffee & Cafes
    `${clampIsoDate(anchorMonth, 17)},BLUE BOTTLE COFFEE #4,-14.50`,
    // New uncategorized transaction for manual categorization in Preview
    `${clampIsoDate(anchorMonth, 19)},Neighborhood Hardware,-46.25`,
  ];

  return {
    fileName: `demo-checking-statement-${anchorMonth}.csv`,
    recommendedAccountId: 'acc-checking',
    content: rows.join('\n'),
  };
}
