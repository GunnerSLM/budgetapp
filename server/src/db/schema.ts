import {
  sqliteTable,
  text,
  integer,
  uniqueIndex,
  index,
  type AnySQLiteColumn,
} from 'drizzle-orm/sqlite-core';

export const members = sqliteTable(
  'members',
  {
    id: text('id').primaryKey(),
    externalIdentity: text('external_identity').notNull(),
    email: text('email'),
    displayName: text('display_name').notNull(),
    role: text('role', { enum: ['owner', 'member'] }).notNull(),
    isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
    createdAt: text('created_at').notNull(),
  },
  (table) => [uniqueIndex('members_external_identity_idx').on(table.externalIdentity)],
);

export const settings = sqliteTable(
  'settings',
  {
    id: integer('id').primaryKey(),
    memberId: text('member_id').references(() => members.id, { onDelete: 'cascade' }),
    currencyCode: text('currency_code').notNull().default('USD'),
    locale: text('locale').notNull().default('en-US'),
    theme: text('theme', { enum: ['light', 'dark', 'system'] })
      .notNull()
      .default('system'),
  },
  (table) => [uniqueIndex('settings_member_idx').on(table.memberId)],
);

export const accounts = sqliteTable(
  'accounts',
  {
    id: text('id').primaryKey(),
    memberId: text('member_id').references(() => members.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    type: text('type', { enum: ['checking', 'savings', 'credit_card', 'cash'] }).notNull(),
    openingBalanceCents: integer('opening_balance_cents').notNull().default(0),
    openingBalanceDate: text('opening_balance_date').notNull(),
    isArchived: integer('is_archived', { mode: 'boolean' }).notNull().default(false),
    createdAt: text('created_at').notNull(),
  },
  (table) => [index('accounts_member_idx').on(table.memberId)],
);

export const categoryGroups = sqliteTable(
  'category_groups',
  {
    id: text('id').primaryKey(),
    memberId: text('member_id').references(() => members.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    kind: text('kind', { enum: ['expense', 'income'] }).notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (table) => [index('category_groups_member_idx').on(table.memberId)],
);

export const categories = sqliteTable(
  'categories',
  {
    id: text('id').primaryKey(),
    memberId: text('member_id').references(() => members.id, { onDelete: 'cascade' }),
    groupId: text('group_id')
      .notNull()
      .references(() => categoryGroups.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    icon: text('icon'),
    color: text('color'),
    defaultMonthlyLimitCents: integer('default_monthly_limit_cents').notNull().default(0),
    rolloverEnabled: integer('rollover_enabled', { mode: 'boolean' }).notNull().default(false),
    rolloverStartMonth: text('rollover_start_month'),
    isArchived: integer('is_archived', { mode: 'boolean' }).notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (table) => [
    index('categories_group_idx').on(table.groupId),
    index('categories_member_idx').on(table.memberId),
  ],
);

export const monthlyBudgets = sqliteTable(
  'monthly_budgets',
  {
    id: text('id').primaryKey(),
    memberId: text('member_id').references(() => members.id, { onDelete: 'cascade' }),
    categoryId: text('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'cascade' }),
    month: text('month').notNull(),
    limitCents: integer('limit_cents').notNull(),
  },
  (table) => [
    uniqueIndex('monthly_budgets_category_month_idx').on(table.categoryId, table.month),
    index('monthly_budgets_month_idx').on(table.month),
    index('monthly_budgets_member_idx').on(table.memberId),
  ],
);

export const recurringItems = sqliteTable(
  'recurring_items',
  {
    id: text('id').primaryKey(),
    memberId: text('member_id').references(() => members.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    payeePattern: text('payee_pattern').notNull(),
    accountId: text('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    categoryId: text('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'cascade' }),
    amountCents: integer('amount_cents').notNull(),
    cadence: text('cadence', {
      enum: ['weekly', 'biweekly', 'monthly', 'quarterly', 'yearly'],
    }).notNull(),
    nextDueDate: text('next_due_date').notNull(),
    isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
  },
  (table) => [index('recurring_items_member_idx').on(table.memberId)],
);

export const transactions = sqliteTable(
  'transactions',
  {
    id: text('id').primaryKey(),
    memberId: text('member_id').references(() => members.id, { onDelete: 'cascade' }),
    accountId: text('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    date: text('date').notNull(),
    payee: text('payee').notNull(),
    notes: text('notes'),
    amountCents: integer('amount_cents').notNull(),
    categoryId: text('category_id').references(() => categories.id, { onDelete: 'set null' }),
    isTransfer: integer('is_transfer', { mode: 'boolean' }).notNull().default(false),
    transferPeerId: text('transfer_peer_id').references((): AnySQLiteColumn => transactions.id, {
      onDelete: 'set null',
    }),
    recurringItemId: text('recurring_item_id').references(() => recurringItems.id, {
      onDelete: 'set null',
    }),
    importHash: text('import_hash'),
    externalId: text('external_id'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('transactions_date_idx').on(table.date),
    index('transactions_account_date_idx').on(table.accountId, table.date),
    index('transactions_category_idx').on(table.categoryId),
    index('transactions_transfer_peer_idx').on(table.transferPeerId),
    index('transactions_recurring_item_idx').on(table.recurringItemId),
    index('transactions_import_hash_idx').on(table.importHash),
    index('transactions_account_external_idx').on(table.accountId, table.externalId),
    index('transactions_member_idx').on(table.memberId),
    index('transactions_member_date_idx').on(table.memberId, table.date),
  ],
);

export const transactionSplits = sqliteTable(
  'transaction_splits',
  {
    id: text('id').primaryKey(),
    transactionId: text('transaction_id')
      .notNull()
      .references(() => transactions.id, { onDelete: 'cascade' }),
    categoryId: text('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'restrict' }),
    amountCents: integer('amount_cents').notNull(),
    memo: text('memo'),
  },
  (table) => [
    index('transaction_splits_tx_idx').on(table.transactionId),
    index('transaction_splits_category_idx').on(table.categoryId),
  ],
);

export const categorizationRules = sqliteTable(
  'categorization_rules',
  {
    id: text('id').primaryKey(),
    memberId: text('member_id').references(() => members.id, { onDelete: 'cascade' }),
    matchField: text('match_field', { enum: ['payee', 'notes'] })
      .notNull()
      .default('payee'),
    matchType: text('match_type', { enum: ['contains', 'exact', 'starts_with', 'regex'] })
      .notNull()
      .default('contains'),
    pattern: text('pattern').notNull(),
    assignCategoryId: text('assign_category_id').references(() => categories.id, {
      onDelete: 'set null',
    }),
    renamePayee: text('rename_payee'),
    priority: integer('priority').notNull().default(0),
    isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
  },
  (table) => [index('categorization_rules_member_idx').on(table.memberId)],
);

export const importProfiles = sqliteTable(
  'import_profiles',
  {
    id: text('id').primaryKey(),
    memberId: text('member_id').references(() => members.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    accountId: text('account_id').references(() => accounts.id, { onDelete: 'set null' }),
    dateColumn: text('date_column').notNull(),
    dateFormat: text('date_format').notNull(),
    payeeColumn: text('payee_column').notNull(),
    amountColumn: text('amount_column'),
    inflowColumn: text('inflow_column'),
    outflowColumn: text('outflow_column'),
    invertSign: integer('invert_sign', { mode: 'boolean' }).notNull().default(false),
    skipRows: integer('skip_rows').notNull().default(0),
  },
  (table) => [index('import_profiles_member_idx').on(table.memberId)],
);
