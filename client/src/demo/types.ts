import type {
  AccountType,
  CategoryKind,
  ImportProfileDetail,
  Member,
  RecurringCadence,
  RuleMatchField,
  RuleMatchType,
  Settings,
} from '@budgetapp/shared';
export interface DemoBodySchema<T> {
  safeParse(input: unknown):
    | { success: true; data: T }
    | { success: false; error: { issues: ReadonlyArray<{ message: string }> } };
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface DemoAccountRecord {
  id: string;
  name: string;
  type: AccountType;
  openingBalanceCents: number;
  openingBalanceDate: string;
  isArchived: boolean;
  createdAt: string;
}

export interface DemoCategoryGroupRecord {
  id: string;
  name: string;
  kind: CategoryKind;
  sortOrder: number;
}

export interface DemoCategoryRecord {
  id: string;
  groupId: string;
  name: string;
  icon: string | null;
  color: string | null;
  defaultMonthlyLimitCents: number;
  rolloverEnabled: boolean;
  rolloverStartMonth: string | null;
  isArchived: boolean;
  sortOrder: number;
}

export interface DemoMonthlyBudgetRecord {
  categoryId: string;
  month: string;
  limitCents: number;
}

interface DemoTransactionSplitRecord {
  id: string;
  transactionId: string;
  categoryId: string;
  amountCents: number;
  memo: string | null;
}

export interface DemoTransactionRecord {
  id: string;
  accountId: string;
  date: string;
  payee: string;
  notes: string | null;
  amountCents: number;
  categoryId: string | null;
  isTransfer: boolean;
  transferPeerId: string | null;
  recurringItemId: string | null;
  externalId: string | null;
  importHash: string | null;
  createdAt: string;
  updatedAt: string;
  splits: DemoTransactionSplitRecord[];
}

export interface DemoRuleRecord {
  id: string;
  matchField: RuleMatchField;
  matchType: RuleMatchType;
  pattern: string;
  assignCategoryId: string | null;
  renamePayee: string | null;
  priority: number;
  isActive: boolean;
}

export interface DemoRecurringRecord {
  id: string;
  name: string;
  payeePattern: string;
  accountId: string;
  categoryId: string;
  amountCents: number;
  cadence: RecurringCadence;
  nextDueDate: string;
  isActive: boolean;
}

export type DemoImportProfileRecord = ImportProfileDetail;

export interface DemoState {
  version: 1;
  seedAnchorMonth: string;
  member: Member;
  settings: Settings;
  accounts: DemoAccountRecord[];
  categoryGroups: DemoCategoryGroupRecord[];
  categories: DemoCategoryRecord[];
  monthlyBudgets: DemoMonthlyBudgetRecord[];
  transactions: DemoTransactionRecord[];
  rules: DemoRuleRecord[];
  recurringItems: DemoRecurringRecord[];
  importProfiles: DemoImportProfileRecord[];
}

export interface DemoStore {
  getState(): DemoState;
  save(): void;
  reset(): DemoState;
  now(): Date;
  currentMonth(): string;
  nowIso(): string;
  nextId(prefix: string): string;
}

export interface DemoRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  body: unknown;
}

export interface DemoRouteContext {
  store: DemoStore;
  parseBody<T>(schema: DemoBodySchema<T>, body: unknown): T;
}

export interface DemoRouteHandler {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE' | '*';
  pattern: RegExp;
  handle(ctx: DemoRouteContext, req: DemoRequest, match: RegExpMatchArray): unknown;
}
