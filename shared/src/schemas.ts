import { z } from 'zod';

export function isValidIsoDate(val: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) return false;
  const [y, m, d] = val.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function isValidYearMonth(val: string): boolean {
  if (!/^\d{4}-\d{2}$/.test(val)) return false;
  const [, m] = val.split('-').map(Number);
  return m >= 1 && m <= 12;
}

/**
 * Checks that a regex pattern compiles and does not contain common catastrophic
 * backtracking (ReDoS) constructs such as nested quantifiers or quantified backreferences.
 */
export function validateSafeRegex(pattern: string): { valid: boolean; reason?: string } {
  try {
    new RegExp(pattern, 'i');
  } catch {
    return { valid: false, reason: 'Invalid regular expression syntax' };
  }

  // Reject backreferences which can cause exponential backtracking
  if (/\\[1-9]/.test(pattern)) {
    return { valid: false, reason: 'Backreferences are not allowed in regex rules' };
  }

  // Detect nested quantifiers: a group containing a quantifier (+, *, {m,n}) followed by a quantifier
  // Strip escaped characters and character classes first to avoid false positives
  const stripped = pattern
    .replace(/\\./g, 'a')
    .replace(/\[[^\]]*\]/g, 'a');

  // Track parentheses stack and whether each open group contains a quantifier
  const stack: boolean[] = [];
  const isQuantifier = (ch: string | undefined) => ch === '+' || ch === '*' || ch === '{';

  for (let i = 0; i < stripped.length; i++) {
    const ch = stripped[i];
    if (ch === '(') {
      stack.push(false);
    } else if (ch === ')') {
      const hadQuantifier = stack.pop() ?? false;
      const next = stripped[i + 1];
      if (hadQuantifier && isQuantifier(next)) {
        return { valid: false, reason: 'Nested quantifiers are not allowed in regex rules' };
      }
      // Propagate quantifier presence to enclosing group
      if (stack.length > 0 && (hadQuantifier || isQuantifier(next))) {
        stack[stack.length - 1] = true;
      }
    } else if (isQuantifier(ch)) {
      if (stack.length > 0) {
        stack[stack.length - 1] = true;
      }
    }
  }

  return { valid: true };
}

export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD date')
  .refine(isValidIsoDate, 'Invalid calendar date');

export const yearMonthSchema = z
  .string()
  .regex(/^\d{4}-\d{2}$/, 'Expected YYYY-MM month')
  .refine(isValidYearMonth, 'Invalid calendar month');

// --- Members & Auth ---
const memberRoleSchema = z.enum(['owner', 'member']);
export type MemberRole = z.infer<typeof memberRoleSchema>;

const memberSchema = z.object({
  id: z.string(),
  externalIdentity: z.string(),
  email: z.string().nullable(),
  displayName: z.string(),
  role: memberRoleSchema,
  isActive: z.boolean(),
  createdAt: z.string(),
});
export type Member = z.infer<typeof memberSchema>;

export const updateMemberSchema = z.object({
  isActive: z.boolean().optional(),
  displayName: z.string().trim().min(1, 'Display name is required').max(120).optional(),
});
export type UpdateMemberInput = z.infer<typeof updateMemberSchema>;

// --- Settings ---
const themeSchema = z.enum(['light', 'dark', 'system']);

const supportedCurrencies: Set<string> | null = (() => {
  try {
    const intlWithSupported = Intl as typeof Intl & {
      supportedValuesOf?: (key: string) => string[];
    };
    if (typeof intlWithSupported.supportedValuesOf === 'function') {
      return new Set(intlWithSupported.supportedValuesOf('currency'));
    }
  } catch {
    // fall through
  }
  return null;
})();

export function isValidCurrencyCode(code: string): boolean {
  if (!/^[A-Z]{3}$/.test(code)) return false;
  if (supportedCurrencies) {
    return supportedCurrencies.has(code);
  }
  try {
    new Intl.NumberFormat('en-US', { style: 'currency', currency: code });
    return true;
  } catch {
    return false;
  }
}

export function isValidLocale(locale: string): boolean {
  const trimmed = locale.trim();
  if (!/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(trimmed)) return false;
  try {
    const canonical = Intl.getCanonicalLocales(trimmed);
    if (canonical.length === 0) return false;
    new Intl.NumberFormat(canonical[0]);
    return true;
  } catch {
    return false;
  }
}

const currencyCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .refine(isValidCurrencyCode, 'Invalid ISO 4217 currency code');

const localeSchema = z
  .string()
  .trim()
  .min(2)
  .max(35)
  .refine(isValidLocale, 'Invalid BCP 47 locale');

const settingsSchema = z.object({
  id: z.number().int(),
  currencyCode: currencyCodeSchema,
  locale: localeSchema,
  theme: themeSchema,
});
export type Settings = z.infer<typeof settingsSchema>;

export const updateSettingsSchema = z.object({
  currencyCode: currencyCodeSchema.optional(),
  locale: localeSchema.optional(),
  theme: themeSchema.optional(),
});
export type UpdateSettingsInput = z.infer<typeof updateSettingsSchema>;

// --- Accounts ---
const accountTypeSchema = z.enum(['checking', 'savings', 'credit_card', 'cash']);
export type AccountType = z.infer<typeof accountTypeSchema>;

const accountSchema = z.object({
  id: z.string(),
  name: z.string().min(1),
  type: accountTypeSchema,
  openingBalanceCents: z.number().int(),
  openingBalanceDate: isoDateSchema,
  isArchived: z.boolean(),
  createdAt: z.string(),
  balanceCents: z.number().int(),
  lastTransactionDate: isoDateSchema.nullable(),
  transactionCount: z.number().int(),
});
export type AccountWithBalance = z.infer<typeof accountSchema>;

export const createAccountSchema = z.object({
  name: z.string().trim().min(1, 'Account name is required').max(100),
  type: accountTypeSchema,
  openingBalanceCents: z.number().int().default(0),
  openingBalanceDate: isoDateSchema,
});
export type CreateAccountInput = z.infer<typeof createAccountSchema>;

export const updateAccountSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  type: accountTypeSchema.optional(),
  openingBalanceCents: z.number().int().optional(),
  openingBalanceDate: isoDateSchema.optional(),
  isArchived: z.boolean().optional(),
});
export type UpdateAccountInput = z.infer<typeof updateAccountSchema>;

// --- Categories & Groups ---
const categoryKindSchema = z.enum(['expense', 'income']);
export type CategoryKind = z.infer<typeof categoryKindSchema>;

const categorySchema = z.object({
  id: z.string(),
  groupId: z.string(),
  name: z.string(),
  icon: z.string().nullable(),
  color: z.string().nullable(),
  defaultMonthlyLimitCents: z.number().int(),
  rolloverEnabled: z.boolean(),
  rolloverStartMonth: yearMonthSchema.nullable(),
  isArchived: z.boolean(),
  sortOrder: z.number().int(),
});
export type Category = z.infer<typeof categorySchema>;

const categoryGroupSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: categoryKindSchema,
  sortOrder: z.number().int(),
  categories: z.array(categorySchema),
});
export type CategoryGroupWithCategories = z.infer<typeof categoryGroupSchema>;

export const createCategoryGroupSchema = z.object({
  name: z.string().trim().min(1).max(80),
  kind: categoryKindSchema,
  sortOrder: z.number().int().optional(),
});
export type CreateCategoryGroupInput = z.infer<typeof createCategoryGroupSchema>;

export const updateCategoryGroupSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  sortOrder: z.number().int().optional(),
});
export type UpdateCategoryGroupInput = z.infer<typeof updateCategoryGroupSchema>;

export const createCategorySchema = z.object({
  groupId: z.string().min(1),
  name: z.string().trim().min(1).max(80),
  icon: z.string().max(40).nullable().optional(),
  color: z.string().max(20).nullable().optional(),
  defaultMonthlyLimitCents: z.number().int().min(0).default(0),
  rolloverEnabled: z.boolean().default(false),
  rolloverStartMonth: yearMonthSchema.nullable().optional(),
  sortOrder: z.number().int().optional(),
});
export type CreateCategoryInput = z.infer<typeof createCategorySchema>;

export const updateCategorySchema = z.object({
  groupId: z.string().min(1).optional(),
  name: z.string().trim().min(1).max(80).optional(),
  icon: z.string().max(40).nullable().optional(),
  color: z.string().max(20).nullable().optional(),
  defaultMonthlyLimitCents: z.number().int().min(0).optional(),
  rolloverEnabled: z.boolean().optional(),
  rolloverStartMonth: yearMonthSchema.nullable().optional(),
  isArchived: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
});
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;

// --- Transactions & Splits ---
const transactionSplitInputSchema = z.object({
  categoryId: z.string().min(1, 'Category is required'),
  amountCents: z.number().int().refine((v) => v !== 0, 'Split amount cannot be zero'),
  memo: z.string().max(200).nullable().optional(),
});
export type TransactionSplitInput = z.infer<typeof transactionSplitInputSchema>;

const transactionSplitSchema = z.object({
  id: z.string(),
  transactionId: z.string(),
  categoryId: z.string(),
  categoryName: z.string().optional(),
  amountCents: z.number().int(),
  memo: z.string().nullable(),
});
export type TransactionSplit = z.infer<typeof transactionSplitSchema>;

const transactionSchema = z.object({
  id: z.string(),
  accountId: z.string(),
  accountName: z.string().optional(),
  date: isoDateSchema,
  payee: z.string(),
  notes: z.string().nullable(),
  amountCents: z.number().int(),
  categoryId: z.string().nullable(),
  categoryName: z.string().nullable().optional(),
  isTransfer: z.boolean(),
  transferPeerId: z.string().nullable(),
  transferPeerAccountId: z.string().nullable().optional(),
  transferPeerAccountName: z.string().nullable().optional(),
  recurringItemId: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  splits: z.array(transactionSplitSchema),
});
export type TransactionDetail = z.infer<typeof transactionSchema>;

export interface TransactionsSummary {
  mode: 'cashflow' | 'transfers';
  count: number;
  inflowCents: number;
  outflowCents: number;
  netCents: number;
  transferVolumeCents: number;
}

export interface ListTransactionsResponse {
  transactions: TransactionDetail[];
  total: number;
  summary: TransactionsSummary;
}

export interface PayeeSuggestion {
  payee: string;
  categoryId: string | null;
  categoryName: string | null;
  lastUsedDate: string;
}

const createStandardTransactionSchema = z
  .object({
    kind: z.literal('standard').default('standard'),
    accountId: z.string().min(1, 'Account is required'),
    date: isoDateSchema,
    payee: z.string().trim().min(1, 'Payee is required').max(160),
    notes: z.string().max(500).nullable().optional(),
    amountCents: z.number().int().refine((v) => v !== 0, 'Amount cannot be zero'),
    categoryId: z.string().min(1).nullable().optional(),
    splits: z.array(transactionSplitInputSchema).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.splits && data.splits.length > 0) {
      if (data.splits.length < 2) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'A split transaction must have at least 2 splits',
          path: ['splits'],
        });
      }
      const sum = data.splits.reduce((acc, s) => acc + s.amountCents, 0);
      if (sum !== data.amountCents) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Split amounts (${sum}) must sum to transaction amount (${data.amountCents})`,
          path: ['splits'],
        });
      }
    }
  });

const createTransferTransactionSchema = z
  .object({
    kind: z.literal('transfer'),
    fromAccountId: z.string().min(1, 'Source account is required'),
    toAccountId: z.string().min(1, 'Destination account is required'),
    date: isoDateSchema,
    amountCents: z.number().int().positive('Transfer amount must be positive'),
    payee: z.string().trim().max(160).optional(),
    notes: z.string().max(500).nullable().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.fromAccountId === data.toAccountId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Source and destination accounts must be different',
        path: ['toAccountId'],
      });
    }
  });

const accountSplitAllocationSchema = z.object({
  accountId: z.string().min(1, 'Account is required'),
  amountCents: z.number().int().refine((v) => v !== 0, 'Allocation amount cannot be zero'),
});
export type AccountSplitAllocationInput = z.infer<typeof accountSplitAllocationSchema>;

export interface AccountSplitAllocationIssue {
  message: string;
  path: (string | number)[];
}

export function findAccountSplitAllocationIssues(
  allocations: ReadonlyArray<AccountSplitAllocationInput>,
  totalAmountCents: number,
): AccountSplitAllocationIssue[] {
  const issues: AccountSplitAllocationIssue[] = [];
  if (!Number.isInteger(totalAmountCents) || totalAmountCents === 0) {
    issues.push({ message: 'Amount cannot be zero', path: ['amountCents'] });
    return issues;
  }
  if (allocations.length < 2) {
    issues.push({
      message: 'An Account Split must have at least 2 accounts',
      path: ['allocations'],
    });
    return issues;
  }

  const seenAccounts = new Set<string>();
  const expectedSign = Math.sign(totalAmountCents);
  let sum = 0;

  for (let i = 0; i < allocations.length; i++) {
    const allocation = allocations[i];
    if (seenAccounts.has(allocation.accountId)) {
      issues.push({
        message: 'Account Split lines must use distinct accounts',
        path: ['allocations', i, 'accountId'],
      });
    }
    seenAccounts.add(allocation.accountId);

    if (!Number.isInteger(allocation.amountCents) || allocation.amountCents === 0) {
      issues.push({
        message: 'Account Split allocation amount cannot be zero',
        path: ['allocations', i, 'amountCents'],
      });
    } else if (Math.sign(allocation.amountCents) !== expectedSign) {
      issues.push({
        message: 'Account Split amounts must match the sign of the total amount',
        path: ['allocations', i, 'amountCents'],
      });
    }
    sum += allocation.amountCents;
  }

  if (sum !== totalAmountCents) {
    issues.push({
      message: `Account Split amounts (${sum}) must sum to transaction amount (${totalAmountCents})`,
      path: ['allocations'],
    });
  }

  return issues;
}

const createAccountSplitTransactionSchema = z
  .object({
    kind: z.literal('account_split'),
    date: isoDateSchema,
    payee: z.string().trim().min(1, 'Payee is required').max(160),
    notes: z.string().max(500).nullable().optional(),
    amountCents: z.number().int().refine((v) => v !== 0, 'Amount cannot be zero'),
    categoryId: z.string().min(1).nullable().optional(),
    allocations: z.array(accountSplitAllocationSchema).min(2, 'An Account Split must have at least 2 accounts'),
  })
  .superRefine((data, ctx) => {
    for (const issue of findAccountSplitAllocationIssues(data.allocations, data.amountCents)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: issue.message,
        path: issue.path,
      });
    }
  });

export const createTransactionSchema = z.union([
  createTransferTransactionSchema,
  createAccountSplitTransactionSchema,
  createStandardTransactionSchema,
]);
export type CreateTransactionInput = z.infer<typeof createTransactionSchema>;

export const updateTransactionSchema = z
  .object({
    accountId: z.string().min(1).optional(),
    date: isoDateSchema.optional(),
    payee: z.string().trim().min(1).max(160).optional(),
    notes: z.string().max(500).nullable().optional(),
    amountCents: z.number().int().refine((v) => v !== 0, 'Amount cannot be zero').optional(),
    categoryId: z.string().min(1).nullable().optional(),
    splits: z.array(transactionSplitInputSchema).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.splits && data.splits.length === 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'A split transaction must have at least 2 splits (or clear splits)',
        path: ['splits'],
      });
    }
    if (data.splits && data.splits.length >= 2 && data.amountCents !== undefined) {
      const sum = data.splits.reduce((acc, s) => acc + s.amountCents, 0);
      if (sum !== data.amountCents) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Split amounts (${sum}) must sum to transaction amount (${data.amountCents})`,
          path: ['splits'],
        });
      }
    }
  });
export type UpdateTransactionInput = z.infer<typeof updateTransactionSchema>;

export const BULK_TRANSACTION_MAX_IDS = 500;

const bulkTransactionIdsSchema = z
  .array(z.string().min(1))
  .min(1, 'Select at least one transaction')
  .max(
    BULK_TRANSACTION_MAX_IDS,
    `Cannot bulk-update more than ${BULK_TRANSACTION_MAX_IDS} transactions at once`,
  );

const bulkCategorizeTransactionsSchema = z.object({
  action: z.literal('categorize'),
  transactionIds: bulkTransactionIdsSchema,
  categoryId: z.string().min(1).nullable(),
});

const bulkChangeAccountTransactionsSchema = z.object({
  action: z.literal('change_account'),
  transactionIds: bulkTransactionIdsSchema,
  accountId: z.string().min(1, 'Account is required'),
});

const bulkDeleteTransactionsSchema = z.object({
  action: z.literal('delete'),
  transactionIds: bulkTransactionIdsSchema,
});

export const bulkTransactionsSchema = z.discriminatedUnion('action', [
  bulkCategorizeTransactionsSchema,
  bulkChangeAccountTransactionsSchema,
  bulkDeleteTransactionsSchema,
]);
export type BulkTransactionsInput = z.infer<typeof bulkTransactionsSchema>;

export interface BulkCategorizeTransactionsResult {
  action: 'categorize';
  updatedCount: number;
  skippedTransferCount: number;
  skippedSplitCount: number;
}

export interface BulkChangeAccountTransactionsResult {
  action: 'change_account';
  updatedCount: number;
  skippedTransferCount: number;
}

export interface BulkDeleteTransactionsResult {
  action: 'delete';
  deletedCount: number;
  deletedPeerCount: number;
}

export type BulkTransactionsResult =
  | BulkCategorizeTransactionsResult
  | BulkChangeAccountTransactionsResult
  | BulkDeleteTransactionsResult;

// --- Monthly Budgets & Overview ---
export const setMonthlyBudgetSchema = z.object({
  limitCents: z.number().int().min(0, 'Limit cannot be negative'),
  applyToDefault: z.boolean().optional().default(false),
});
export type SetMonthlyBudgetInput = z.infer<typeof setMonthlyBudgetSchema>;

export interface MonthlyBudgetCategory {
  id: string;
  groupId: string;
  name: string;
  icon: string | null;
  color: string | null;
  defaultMonthlyLimitCents: number;
  rolloverEnabled: boolean;
  rolloverStartMonth: string | null;
  sortOrder: number;
  limitCents: number;
  isMonthOverride: boolean;
  carryoverCents: number;
  effectiveLimitCents: number;
  spentCents: number;
  remainingCents: number;
}

export interface MonthlyBudgetGroup {
  id: string;
  name: string;
  kind: CategoryKind;
  sortOrder: number;
  categories: MonthlyBudgetCategory[];
  totalLimitCents: number;
  totalCarryoverCents: number;
  totalEffectiveLimitCents: number;
  totalSpentCents: number;
  totalRemainingCents: number;
}

interface MonthlyBudgetSummary {
  totalIncomeCents: number;
  totalBudgetedCents: number;
  totalCarryoverCents: number;
  totalEffectiveBudgetCents: number;
  totalSpentCents: number;
  totalRemainingCents: number;
  uncategorizedExpenseCents: number;
  uncategorizedIncomeCents: number;
}

export interface MonthlyBudgetResponse {
  month: string;
  summary: MonthlyBudgetSummary;
  groups: MonthlyBudgetGroup[];
}

export interface OverviewSpendingBreakdownItem {
  categoryId: string | null;
  categoryName: string;
  groupName: string;
  color: string;
  spentCents: number;
  sharePct: number;
  isArchived: boolean;
}

export interface OverviewResponse {
  month: string;
  summary: {
    incomeCents: number;
    spentCents: number;
    budgetedCents: number;
    effectiveBudgetCents: number;
    remainingBudgetCents: number;
    netCashflowCents: number;
    uncategorizedCount: number;
  };
  budgetSnapshot: MonthlyBudgetCategory[];
  spendingBreakdown: OverviewSpendingBreakdownItem[];
  recentTransactions: TransactionDetail[];
  upcomingRecurring: RecurringItemDetail[];
}

export interface TrendsMonthlyPoint {
  month: string;
  incomeCents: number;
  spentCents: number;
  netCents: number;
}

interface TrendsCategoryMonthPoint {
  month: string;
  spentCents: number;
}

export interface TrendsCategoryBreakdownItem {
  categoryId: string | null;
  categoryName: string;
  groupName: string;
  color: string;
  totalSpentCents: number;
  avgMonthlySpentCents: number;
  sharePct: number;
  monthlySeries: TrendsCategoryMonthPoint[];
}

export interface TrendsAccountCashflowItem {
  accountId: string;
  accountName: string;
  accountType: AccountType;
  isArchived: boolean;
  color: string;
  totalIncomeCents: number;
  totalSpentCents: number;
  netSavingsCents: number;
  monthlySeries: TrendsMonthlyPoint[];
}

interface TrendsSummary {
  totalIncomeCents: number;
  totalSpentCents: number;
  netSavingsCents: number;
  avgMonthlyIncomeCents: number;
  avgMonthlySpentCents: number;
  savingsRatePct: number | null;
}

export interface TrendsResponse {
  months: 6 | 12;
  startMonth: string;
  endMonth: string;
  summary: TrendsSummary;
  monthlyCashflow: TrendsMonthlyPoint[];
  categoryBreakdown: TrendsCategoryBreakdownItem[];
  cashflowByAccount: TrendsAccountCashflowItem[];
}

// --- Auto-Categorization Rules ---
const ruleMatchFieldSchema = z.enum(['payee', 'notes']);
export type RuleMatchField = z.infer<typeof ruleMatchFieldSchema>;

const ruleMatchTypeSchema = z.enum(['contains', 'exact', 'starts_with', 'regex']);
export type RuleMatchType = z.infer<typeof ruleMatchTypeSchema>;

const baseRuleSchema = z.object({
  matchField: ruleMatchFieldSchema.default('payee'),
  matchType: ruleMatchTypeSchema.default('contains'),
  pattern: z.string().trim().min(1, 'Pattern is required').max(200),
  assignCategoryId: z.string().min(1).nullable().optional(),
  renamePayee: z.string().trim().max(160).nullable().optional(),
  priority: z.number().int().default(0),
  isActive: z.boolean().default(true),
});

export const createRuleSchema = baseRuleSchema.superRefine((data, ctx) => {
  if (data.matchType === 'regex') {
    const check = validateSafeRegex(data.pattern);
    if (!check.valid) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: check.reason ?? 'Invalid regex pattern',
        path: ['pattern'],
      });
    }
  }
});
export type CreateRuleInput = z.infer<typeof createRuleSchema>;

export const updateRuleSchema = baseRuleSchema.partial().superRefine((data, ctx) => {
  if (data.matchType === 'regex' && data.pattern !== undefined) {
    const check = validateSafeRegex(data.pattern);
    if (!check.valid) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: check.reason ?? 'Invalid regex pattern',
        path: ['pattern'],
      });
    }
  }
});
export type UpdateRuleInput = z.infer<typeof updateRuleSchema>;

export interface CategorizationRuleDetail {
  id: string;
  matchField: RuleMatchField;
  matchType: RuleMatchType;
  pattern: string;
  assignCategoryId: string | null;
  assignCategoryName: string | null;
  renamePayee: string | null;
  priority: number;
  isActive: boolean;
}

// --- Recurring Bills & Income ---
const recurringCadenceSchema = z.enum([
  'weekly',
  'biweekly',
  'monthly',
  'quarterly',
  'yearly',
]);
export type RecurringCadence = z.infer<typeof recurringCadenceSchema>;

export const createRecurringSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(120),
  payeePattern: z.string().trim().min(1, 'Payee pattern is required').max(160),
  accountId: z.string().min(1, 'Account is required'),
  categoryId: z.string().min(1, 'Category is required'),
  amountCents: z.number().int().refine((v) => v !== 0, 'Amount cannot be zero'),
  cadence: recurringCadenceSchema,
  nextDueDate: isoDateSchema,
  isActive: z.boolean().default(true),
});
export type CreateRecurringInput = z.infer<typeof createRecurringSchema>;

export const updateRecurringSchema = createRecurringSchema.partial();
export type UpdateRecurringInput = z.infer<typeof updateRecurringSchema>;

export const logRecurringSchema = z.object({
  date: isoDateSchema.optional(),
  amountCents: z.number().int().refine((v) => v !== 0).optional(),
  notes: z.string().max(500).nullable().optional(),
});
export type LogRecurringInput = z.infer<typeof logRecurringSchema>;

export interface RecurringItemDetail {
  id: string;
  name: string;
  payeePattern: string;
  accountId: string;
  accountName: string | null;
  categoryId: string;
  categoryName: string | null;
  amountCents: number;
  cadence: RecurringCadence;
  nextDueDate: string;
  isActive: boolean;
}

// --- Import Profiles & CSV/OFX Import ---
const csvColumnMappingSchema = z.object({
  dateColumn: z.string().min(1),
  dateFormat: z.string().default('auto'),
  payeeColumn: z.string().min(1),
  amountColumn: z.string().nullable().optional(),
  inflowColumn: z.string().nullable().optional(),
  outflowColumn: z.string().nullable().optional(),
  invertSign: z.boolean().default(false),
  skipRows: z.number().int().min(0).default(0),
});
export type CsvColumnMapping = z.infer<typeof csvColumnMappingSchema>;

export const createImportProfileSchema = csvColumnMappingSchema.extend({
  name: z.string().trim().min(1, 'Profile name is required').max(100),
  accountId: z.string().min(1).nullable().optional(),
});
export type CreateImportProfileInput = z.infer<typeof createImportProfileSchema>;

export const updateImportProfileSchema = z.object({
  name: z.string().trim().min(1, 'Profile name is required').max(100).optional(),
  accountId: z.string().min(1).nullable().optional(),
  dateColumn: z.string().min(1).optional(),
  dateFormat: z.string().optional(),
  payeeColumn: z.string().min(1).optional(),
  amountColumn: z.string().nullable().optional(),
  inflowColumn: z.string().nullable().optional(),
  outflowColumn: z.string().nullable().optional(),
  invertSign: z.boolean().optional(),
  skipRows: z.number().int().min(0).optional(),
});
export type UpdateImportProfileInput = z.infer<typeof updateImportProfileSchema>;

export interface ImportProfileDetail {
  id: string;
  name: string;
  accountId: string | null;
  dateColumn: string;
  dateFormat: string;
  payeeColumn: string;
  amountColumn: string | null;
  inflowColumn: string | null;
  outflowColumn: string | null;
  invertSign: boolean;
  skipRows: number;
}

export const importPreviewRequestSchema = z.object({
  accountId: z.string().min(1),
  fileName: z.string().min(1).max(255),
  content: z.string().min(1).max(10_000_000, 'Import file exceeds 10 MB limit'),
  mapping: csvColumnMappingSchema.optional(),
});
export type ImportPreviewRequest = z.infer<typeof importPreviewRequestSchema>;

export interface ImportPreviewRow {
  rowKey: string;
  date: string;
  originalPayee: string;
  payee: string;
  notes: string | null;
  amountCents: number;
  categoryId: string | null;
  categoryName: string | null;
  isDuplicate: boolean;
  duplicateReason: string | null;
  matchedRuleId: string | null;
  matchedRecurringId: string | null;
  matchedRecurringName: string | null;
  importHash: string;
  externalId: string | null;
}

export interface ImportPreviewResponse {
  fileType: 'csv' | 'ofx';
  detectedHeaders: string[];
  suggestedMapping: CsvColumnMapping | null;
  rows: ImportPreviewRow[];
  parseErrors: string[];
}

const importCommitRowSchema = z.object({
  date: isoDateSchema,
  payee: z.string().trim().min(1).max(160),
  notes: z.string().max(500).nullable().optional(),
  amountCents: z.number().int().refine((v) => v !== 0),
  categoryId: z.string().min(1).nullable().optional(),
  recurringItemId: z.string().min(1).nullable().optional(),
  importHash: z.string().nullable().optional(),
  externalId: z.string().nullable().optional(),
});

export const importCommitRequestSchema = z.object({
  accountId: z.string().min(1),
  rows: z
    .array(importCommitRowSchema)
    .min(1, 'Select at least one row to import')
    .max(10_000, 'Cannot import more than 10,000 rows at once'),
});
export type ImportCommitRequest = z.infer<typeof importCommitRequestSchema>;

// --- Database Inspector (Owner-only read-only) ---
export const DATABASE_INSPECTOR_TABLES = [
  'members',
  'settings',
  'accounts',
  'category_groups',
  'categories',
  'monthly_budgets',
  'recurring_items',
  'transactions',
  'transaction_splits',
  'categorization_rules',
  'import_profiles',
] as const;

export type DatabaseInspectorTableName = (typeof DATABASE_INSPECTOR_TABLES)[number];

type DatabaseInspectorColumnKind =
  | 'id'
  | 'text'
  | 'integer'
  | 'cents'
  | 'boolean'
  | 'date'
  | 'datetime'
  | 'enum';

export type DatabaseInspectorReferenceTable =
  | 'members'
  | 'accounts'
  | 'category_groups'
  | 'categories'
  | 'recurring_items'
  | 'transactions';

export interface DatabaseInspectorColumnMeta {
  name: string;
  kind: DatabaseInspectorColumnKind;
  nullable: boolean;
  primaryKey: boolean;
  referencesTable?: DatabaseInspectorReferenceTable;
}

interface DatabaseInspectorTableSummary {
  name: DatabaseInspectorTableName;
  rowCount: number;
}

export interface DatabaseInspectorMigration {
  id: number;
  hash: string;
  createdAt: number;
}

export interface DatabaseInspectorOverview {
  databaseSizeBytes: number;
  journalMode: string;
  migrationsCount: number;
  latestMigration: DatabaseInspectorMigration | null;
  migrations: DatabaseInspectorMigration[];
  tables: DatabaseInspectorTableSummary[];
  members: Array<{
    id: string;
    displayName: string;
    role: MemberRole;
    isActive: boolean;
  }>;
}

export type DatabaseInspectorCellValue = string | number | null;

export interface DatabaseInspectorTableQuery {
  limit?: number;
  offset?: number;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  memberId?: string;
  search?: string;
}

export interface DatabaseInspectorTableResponse {
  table: DatabaseInspectorTableName;
  columns: DatabaseInspectorColumnMeta[];
  rows: Record<string, DatabaseInspectorCellValue>[];
  total: number;
  limit: number;
  offset: number;
  sortBy: string;
  sortDir: 'asc' | 'desc';
  lookups: Partial<Record<DatabaseInspectorReferenceTable, Record<string, string>>>;
}
