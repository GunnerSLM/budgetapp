import { addMonths } from '@budgetapp/shared';
import type {
  DemoAccountRecord,
  DemoCategoryGroupRecord,
  DemoCategoryRecord,
  DemoImportProfileRecord,
  DemoMonthlyBudgetRecord,
  DemoRecurringRecord,
  DemoRuleRecord,
  DemoState,
  DemoTransactionRecord,
} from './types';

function formatLocalYearMonth(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

function daysInMonth(yearMonth: string): number {
  const [y, m] = yearMonth.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function clampIsoDate(yearMonth: string, day: number): string {
  const clamped = Math.max(1, Math.min(day, daysInMonth(yearMonth)));
  return `${yearMonth}-${String(clamped).padStart(2, '0')}`;
}

export function generateDemoSeed(now: Date): DemoState {
  const anchorMonth = formatLocalYearMonth(now);
  const startMonth = addMonths(anchorMonth, -11);
  const rolloverStartMonth = addMonths(anchorMonth, -3);
  const createdAtBase = `${startMonth}-01T09:00:00.000Z`;
  const anchorDay = now.getDate();

  const accounts: DemoAccountRecord[] = [
    {
      id: 'acc-checking',
      name: 'Primary Checking',
      type: 'checking',
      openingBalanceCents: 625000,
      openingBalanceDate: `${startMonth}-01`,
      isArchived: false,
      createdAt: createdAtBase,
    },
    {
      id: 'acc-savings',
      name: 'High-Yield Savings',
      type: 'savings',
      openingBalanceCents: 1480000,
      openingBalanceDate: `${startMonth}-01`,
      isArchived: false,
      createdAt: createdAtBase,
    },
    {
      id: 'acc-credit',
      name: 'Everyday Rewards Card',
      type: 'credit_card',
      openingBalanceCents: -42000,
      openingBalanceDate: `${startMonth}-01`,
      isArchived: false,
      createdAt: createdAtBase,
    },
    {
      id: 'acc-cash',
      name: 'Cash Wallet',
      type: 'cash',
      openingBalanceCents: 24000,
      openingBalanceDate: `${startMonth}-01`,
      isArchived: false,
      createdAt: createdAtBase,
    },
  ];

  const categoryGroups: DemoCategoryGroupRecord[] = [
    { id: 'grp-housing', name: 'Housing & Utilities', kind: 'expense', sortOrder: 1 },
    { id: 'grp-daily', name: 'Daily Living', kind: 'expense', sortOrder: 2 },
    { id: 'grp-sinking', name: 'Sinking Funds', kind: 'expense', sortOrder: 3 },
    { id: 'grp-lifestyle', name: 'Lifestyle & Health', kind: 'expense', sortOrder: 4 },
    { id: 'grp-income', name: 'Income', kind: 'income', sortOrder: 5 },
  ];

  const categories: DemoCategoryRecord[] = [
    {
      id: 'cat-rent',
      groupId: 'grp-housing',
      name: 'Rent & Housing',
      icon: 'home',
      color: '#3D7A5A',
      defaultMonthlyLimitCents: 185000,
      rolloverEnabled: false,
      rolloverStartMonth: null,
      isArchived: false,
      sortOrder: 1,
    },
    {
      id: 'cat-utilities',
      groupId: 'grp-housing',
      name: 'Electric & Water',
      icon: 'zap',
      color: '#4A7C9B',
      defaultMonthlyLimitCents: 16500,
      rolloverEnabled: false,
      rolloverStartMonth: null,
      isArchived: false,
      sortOrder: 2,
    },
    {
      id: 'cat-internet',
      groupId: 'grp-housing',
      name: 'Fiber Internet',
      icon: 'wifi',
      color: '#5C8D73',
      defaultMonthlyLimitCents: 7500,
      rolloverEnabled: false,
      rolloverStartMonth: null,
      isArchived: false,
      sortOrder: 3,
    },
    {
      id: 'cat-groceries',
      groupId: 'grp-daily',
      name: 'Groceries',
      icon: 'shopping-cart',
      color: '#3D7A5A',
      defaultMonthlyLimitCents: 60000,
      rolloverEnabled: false,
      rolloverStartMonth: null,
      isArchived: false,
      sortOrder: 1,
    },
    {
      id: 'cat-dining',
      groupId: 'grp-daily',
      name: 'Dining Out',
      icon: 'utensils',
      color: '#C88A2E',
      defaultMonthlyLimitCents: 26000,
      rolloverEnabled: false,
      rolloverStartMonth: null,
      isArchived: false,
      sortOrder: 2,
    },
    {
      id: 'cat-coffee',
      groupId: 'grp-daily',
      name: 'Coffee & Cafes',
      icon: 'coffee',
      color: '#B86B52',
      defaultMonthlyLimitCents: 7500,
      rolloverEnabled: false,
      rolloverStartMonth: null,
      isArchived: false,
      sortOrder: 3,
    },
    {
      id: 'cat-transit',
      groupId: 'grp-daily',
      name: 'Transportation',
      icon: 'car',
      color: '#6E7F80',
      defaultMonthlyLimitCents: 18000,
      rolloverEnabled: false,
      rolloverStartMonth: null,
      isArchived: false,
      sortOrder: 4,
    },
    {
      id: 'cat-shopping',
      groupId: 'grp-daily',
      name: 'Household Goods',
      icon: 'shopping-bag',
      color: '#8B6D9C',
      defaultMonthlyLimitCents: 17500,
      rolloverEnabled: false,
      rolloverStartMonth: null,
      isArchived: false,
      sortOrder: 5,
    },
    {
      id: 'cat-travel',
      groupId: 'grp-sinking',
      name: 'Travel Fund',
      icon: 'plane',
      color: '#4A7C9B',
      defaultMonthlyLimitCents: 25000,
      rolloverEnabled: true,
      rolloverStartMonth,
      isArchived: false,
      sortOrder: 1,
    },
    {
      id: 'cat-maintenance',
      groupId: 'grp-sinking',
      name: 'Home & Auto Maintenance',
      icon: 'wrench',
      color: '#C4513B',
      defaultMonthlyLimitCents: 15000,
      rolloverEnabled: true,
      rolloverStartMonth,
      isArchived: false,
      sortOrder: 2,
    },
    {
      id: 'cat-subscriptions',
      groupId: 'grp-lifestyle',
      name: 'Subscriptions',
      icon: 'repeat',
      color: '#8B6D9C',
      defaultMonthlyLimitCents: 6500,
      rolloverEnabled: false,
      rolloverStartMonth: null,
      isArchived: false,
      sortOrder: 1,
    },
    {
      id: 'cat-health',
      groupId: 'grp-lifestyle',
      name: 'Health & Fitness',
      icon: 'heart',
      color: '#5C8D73',
      defaultMonthlyLimitCents: 12000,
      rolloverEnabled: false,
      rolloverStartMonth: null,
      isArchived: false,
      sortOrder: 2,
    },
    {
      id: 'cat-salary',
      groupId: 'grp-income',
      name: 'Primary Salary',
      icon: 'briefcase',
      color: '#3D7A5A',
      defaultMonthlyLimitCents: 580000,
      rolloverEnabled: false,
      rolloverStartMonth: null,
      isArchived: false,
      sortOrder: 1,
    },
    {
      id: 'cat-freelance',
      groupId: 'grp-income',
      name: 'Freelance & Side Projects',
      icon: 'sparkles',
      color: '#5C8D73',
      defaultMonthlyLimitCents: 50000,
      rolloverEnabled: false,
      rolloverStartMonth: null,
      isArchived: false,
      sortOrder: 2,
    },
  ];

  const monthlyBudgets: DemoMonthlyBudgetRecord[] = [
    {
      categoryId: 'cat-dining',
      month: anchorMonth,
      limitCents: 28000,
    },
  ];

  const transactions: DemoTransactionRecord[] = [];
  let seq = 1;

  function addTx(input: {
    accountId: string;
    date: string;
    payee: string;
    amountCents: number;
    categoryId: string | null;
    notes?: string | null;
    isTransfer?: boolean;
    transferPeerId?: string | null;
    recurringItemId?: string | null;
    splits?: Array<{ categoryId: string; amountCents: number; memo?: string | null }>;
  }): string {
    const id = `tx-seed-${String(seq++).padStart(4, '0')}`;
    const timestamp = `${input.date}T12:${String(seq % 60).padStart(2, '0')}:00.000Z`;
    const splits = (input.splits ?? []).map((s, idx) => ({
      id: `${id}-split-${idx + 1}`,
      transactionId: id,
      categoryId: s.categoryId,
      amountCents: s.amountCents,
      memo: s.memo ?? null,
    }));

    transactions.push({
      id,
      accountId: input.accountId,
      date: input.date,
      payee: input.payee,
      notes: input.notes ?? null,
      amountCents: input.amountCents,
      categoryId: splits.length > 0 || input.isTransfer ? null : input.categoryId,
      isTransfer: input.isTransfer ?? false,
      transferPeerId: input.transferPeerId ?? null,
      recurringItemId: input.recurringItemId ?? null,
      externalId: null,
      importHash: null,
      createdAt: timestamp,
      updatedAt: timestamp,
      splits,
    });
    return id;
  }

  function addTransfer(input: {
    fromAccountId: string;
    toAccountId: string;
    date: string;
    amountCents: number;
    payee: string;
    notes?: string | null;
  }): void {
    const outId = `tx-seed-${String(seq++).padStart(4, '0')}`;
    const inId = `tx-seed-${String(seq++).padStart(4, '0')}`;
    const timestamp = `${input.date}T14:00:00.000Z`;

    transactions.push(
      {
        id: outId,
        accountId: input.fromAccountId,
        date: input.date,
        payee: input.payee,
        notes: input.notes ?? null,
        amountCents: -input.amountCents,
        categoryId: null,
        isTransfer: true,
        transferPeerId: inId,
        recurringItemId: null,
        externalId: null,
        importHash: null,
        createdAt: timestamp,
        updatedAt: timestamp,
        splits: [],
      },
      {
        id: inId,
        accountId: input.toAccountId,
        date: input.date,
        payee: input.payee,
        notes: input.notes ?? null,
        amountCents: input.amountCents,
        categoryId: null,
        isTransfer: true,
        transferPeerId: outId,
        recurringItemId: null,
        externalId: null,
        importHash: null,
        createdAt: timestamp,
        updatedAt: timestamp,
        splits: [],
      },
    );
  }

  // Generate 12 consecutive months: startMonth .. anchorMonth
  for (let i = 0; i < 12; i++) {
    const ym = addMonths(startMonth, i);
    const isAnchor = ym === anchorMonth;
    const seasonalDelta = ((i % 4) - 1) * 850; // deterministic mild monthly variation

    // Paychecks (1st and 15th; in anchor month, 15th is left as upcoming recurring if today < 20, or already posted)
    addTx({
      accountId: 'acc-checking',
      date: clampIsoDate(ym, 1),
      payee: 'Northstar Labs Payroll',
      amountCents: 290000,
      categoryId: 'cat-salary',
      recurringItemId: 'rec-salary',
    });

    if (!isAnchor) {
      addTx({
        accountId: 'acc-checking',
        date: clampIsoDate(ym, 15),
        payee: 'Northstar Labs Payroll',
        amountCents: 290000,
        categoryId: 'cat-salary',
        recurringItemId: 'rec-salary',
      });
    } else {
      // Mid-month freelance payout in anchor month so income feels realistic even before 2nd paycheck logs
      addTx({
        accountId: 'acc-checking',
        date: clampIsoDate(ym, Math.min(anchorDay, 12)),
        payee: 'Studio Advisory Retainer',
        amountCents: 85000,
        categoryId: 'cat-freelance',
      });
    }

    // Periodic freelance income every other month
    if (!isAnchor && i % 2 === 0) {
      addTx({
        accountId: 'acc-checking',
        date: clampIsoDate(ym, 18),
        payee: 'Design Consulting Invoice',
        amountCents: 45000 + (i % 3) * 12000,
        categoryId: 'cat-freelance',
      });
    }

    // Housing: Rent (1st), Utilities (7th), Internet (10th — left as upcoming bill in anchor month)
    addTx({
      accountId: 'acc-checking',
      date: clampIsoDate(ym, 1),
      payee: 'Oakridge Apartments',
      amountCents: -185000,
      categoryId: 'cat-rent',
      recurringItemId: 'rec-rent',
    });

    addTx({
      accountId: 'acc-checking',
      date: clampIsoDate(ym, 7),
      payee: 'Pacific Gas & Electric',
      amountCents: -(13800 + Math.abs(seasonalDelta)),
      categoryId: 'cat-utilities',
    });

    if (!isAnchor) {
      addTx({
        accountId: 'acc-credit',
        date: clampIsoDate(ym, 14),
        payee: 'Sonic Fiber Internet',
        amountCents: -7500,
        categoryId: 'cat-internet',
        recurringItemId: 'rec-internet',
      });
    }

    // Groceries (weekly trips)
    addTx({
      accountId: 'acc-credit',
      date: clampIsoDate(ym, 3),
      payee: "Trader Joe's",
      amountCents: -(14250 + (i % 3) * 900),
      categoryId: 'cat-groceries',
    });
    addTx({
      accountId: 'acc-credit',
      date: clampIsoDate(ym, 11),
      payee: 'Whole Foods Market',
      amountCents: -(16840 + (i % 4) * 650),
      categoryId: 'cat-groceries',
    });
    if (!isAnchor || anchorDay >= 18) {
      addTx({
        accountId: 'acc-credit',
        date: clampIsoDate(ym, 19),
        payee: "Trader Joe's",
        amountCents: -(13420 + (i % 2) * 1100),
        categoryId: 'cat-groceries',
      });
    }

    // Category Split transaction every month (Target / Costco run split across Groceries + Household Goods + Maintenance)
    const grocerySplit = -(8200 + (i % 3) * 500);
    const householdSplit = -(4650 + (i % 2) * 400);
    const maintSplit = i % 3 === 0 ? -3200 : 0;
    const splitItems = [
      { categoryId: 'cat-groceries', amountCents: grocerySplit, memo: 'Pantry & produce' },
      { categoryId: 'cat-shopping', amountCents: householdSplit, memo: 'Paper goods & kitchen' },
    ];
    if (maintSplit !== 0) {
      splitItems.push({
        categoryId: 'cat-maintenance',
        amountCents: maintSplit,
        memo: 'Air filters & bulbs',
      });
    }
    const splitTotal = splitItems.reduce((sum, s) => sum + s.amountCents, 0);
    addTx({
      accountId: 'acc-credit',
      date: clampIsoDate(ym, 9),
      payee: 'Target',
      amountCents: splitTotal,
      categoryId: null,
      notes: 'Monthly household stock-up',
      splits: splitItems,
    });

    // Dining & Coffee
    addTx({
      accountId: 'acc-credit',
      date: clampIsoDate(ym, 5),
      payee: 'Nopa Bistro',
      amountCents: -(8450 + (i % 3) * 1200),
      categoryId: 'cat-dining',
    });
    addTx({
      accountId: 'acc-credit',
      date: clampIsoDate(ym, 13),
      payee: 'Ramen Nagi',
      amountCents: -(5280 + (i % 2) * 750),
      categoryId: 'cat-dining',
    });
    addTx({
      accountId: 'acc-cash',
      date: clampIsoDate(ym, 6),
      payee: 'Blue Bottle Coffee',
      amountCents: -1850,
      categoryId: 'cat-coffee',
    });
    addTx({
      accountId: 'acc-cash',
      date: clampIsoDate(ym, 14),
      payee: 'Local Farmers Market',
      amountCents: -3400,
      categoryId: 'cat-groceries',
    });

    // Transportation, Health, Subscriptions
    addTx({
      accountId: 'acc-credit',
      date: clampIsoDate(ym, 8),
      payee: 'Clipper Transit Reload',
      amountCents: -9500,
      categoryId: 'cat-transit',
    });
    addTx({
      accountId: 'acc-credit',
      date: clampIsoDate(ym, 4),
      payee: 'Equinox Climbing Gym',
      amountCents: -9200,
      categoryId: 'cat-health',
    });
    addTx({
      accountId: 'acc-credit',
      date: clampIsoDate(ym, 12),
      payee: 'Spotify Family',
      amountCents: -1999,
      categoryId: 'cat-subscriptions',
      recurringItemId: 'rec-spotify',
    });

    // Sinking fund spending (lighter than monthly limit so Travel & Maintenance accumulate positive rollover!)
    if (i === 9) {
      addTx({
        accountId: 'acc-credit',
        date: clampIsoDate(ym, 16),
        payee: 'Alaska Airlines',
        amountCents: -18500,
        categoryId: 'cat-travel',
        notes: 'Weekend flight booking',
      });
    }
    if (i === 10) {
      addTx({
        accountId: 'acc-credit',
        date: clampIsoDate(ym, 14),
        payee: 'Bay Area Tire & Service',
        amountCents: -9500,
        categoryId: 'cat-maintenance',
        notes: 'Oil change & tire rotation',
      });
    }

    // Paired Transfers: Checking -> High-Yield Savings & Checking -> Credit Card payment
    addTransfer({
      fromAccountId: 'acc-checking',
      toAccountId: 'acc-savings',
      date: clampIsoDate(ym, 5),
      amountCents: 65000,
      payee: 'Monthly Savings Transfer',
      notes: 'Automatic emergency & travel savings',
    });

    addTransfer({
      fromAccountId: 'acc-checking',
      toAccountId: 'acc-credit',
      date: clampIsoDate(ym, 16),
      amountCents: 95000,
      payee: 'Credit Card Auto-Pay',
    });
  }

  // Add 2 uncategorized transactions in anchorMonth so Overview's uncategorized banner renders
  addTx({
    accountId: 'acc-credit',
    date: clampIsoDate(anchorMonth, 10),
    payee: 'Powell Street Bookstore',
    amountCents: -3840,
    categoryId: null,
    notes: 'Needs category review',
  });
  addTx({
    accountId: 'acc-checking',
    date: clampIsoDate(anchorMonth, 12),
    payee: 'Venmo — Alex Chen',
    amountCents: -4200,
    categoryId: null,
    notes: 'Split dinner share',
  });

  const recurringItems: DemoRecurringRecord[] = [
    {
      id: 'rec-internet',
      name: 'Sonic Fiber Internet',
      payeePattern: 'sonic fiber',
      accountId: 'acc-credit',
      categoryId: 'cat-internet',
      amountCents: -7500,
      cadence: 'monthly',
      nextDueDate: clampIsoDate(anchorMonth, 18),
      isActive: true,
    },
    {
      id: 'rec-salary',
      name: 'Northstar Labs Payroll',
      payeePattern: 'northstar labs',
      accountId: 'acc-checking',
      categoryId: 'cat-salary',
      amountCents: 290000,
      cadence: 'biweekly',
      nextDueDate: clampIsoDate(anchorMonth, 15),
      isActive: true,
    },
    {
      id: 'rec-cloud',
      name: 'iCloud+ Storage',
      payeePattern: 'icloud',
      accountId: 'acc-credit',
      categoryId: 'cat-subscriptions',
      amountCents: -999,
      cadence: 'monthly',
      nextDueDate: clampIsoDate(anchorMonth, 24),
      isActive: true,
    },
    {
      id: 'rec-rent',
      name: 'Oakridge Apartments',
      payeePattern: 'oakridge apartments',
      accountId: 'acc-checking',
      categoryId: 'cat-rent',
      amountCents: -185000,
      cadence: 'monthly',
      nextDueDate: clampIsoDate(addMonths(anchorMonth, 1), 1),
      isActive: true,
    },
    {
      id: 'rec-spotify',
      name: 'Spotify Family',
      payeePattern: 'spotify',
      accountId: 'acc-credit',
      categoryId: 'cat-subscriptions',
      amountCents: -1999,
      cadence: 'monthly',
      nextDueDate: clampIsoDate(addMonths(anchorMonth, 1), 12),
      isActive: true,
    },
  ];

  const rules: DemoRuleRecord[] = [
    {
      id: 'rule-tjs',
      matchField: 'payee',
      matchType: 'contains',
      pattern: "trader joe's",
      assignCategoryId: 'cat-groceries',
      renamePayee: "Trader Joe's",
      priority: 10,
      isActive: true,
    },
    {
      id: 'rule-coffee',
      matchField: 'payee',
      matchType: 'contains',
      pattern: 'blue bottle',
      assignCategoryId: 'cat-coffee',
      renamePayee: 'Blue Bottle Coffee',
      priority: 20,
      isActive: true,
    },
    {
      id: 'rule-spotify',
      matchField: 'payee',
      matchType: 'contains',
      pattern: 'spotify',
      assignCategoryId: 'cat-subscriptions',
      renamePayee: 'Spotify Family',
      priority: 30,
      isActive: true,
    },
    {
      id: 'rule-transit',
      matchField: 'payee',
      matchType: 'contains',
      pattern: 'clipper',
      assignCategoryId: 'cat-transit',
      renamePayee: 'Clipper Transit Reload',
      priority: 40,
      isActive: true,
    },
  ];

  const importProfiles: DemoImportProfileRecord[] = [
    {
      id: 'imp-checking-csv',
      name: 'Primary Checking CSV',
      accountId: 'acc-checking',
      dateColumn: 'Date',
      dateFormat: 'auto',
      payeeColumn: 'Description',
      amountColumn: 'Amount',
      inflowColumn: null,
      outflowColumn: null,
      invertSign: false,
      skipRows: 0,
    },
  ];

  return {
    version: 1,
    seedAnchorMonth: anchorMonth,
    member: {
      id: 'demo-member-1',
      externalIdentity: 'demo@budgetapp.local',
      email: 'demo@budgetapp.local',
      displayName: 'Alex Rivera (Demo)',
      role: 'member',
      isActive: true,
      createdAt: createdAtBase,
    },
    settings: {
      id: 1,
      currencyCode: 'USD',
      locale: 'en-US',
      theme: 'light',
    },
    accounts,
    categoryGroups,
    categories,
    monthlyBudgets,
    transactions,
    rules,
    recurringItems,
    importProfiles,
  };
}
