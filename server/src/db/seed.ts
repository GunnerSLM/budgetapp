import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { count } from 'drizzle-orm';
import { currentYearMonth } from '@budgetapp/shared';
import { createDatabase, type AppDatabase } from './index.js';
import { settings, categoryGroups, categories } from './schema.js';

interface SeedCategory {
  name: string;
  color: string;
  defaultMonthlyLimitCents: number;
  rolloverEnabled?: boolean;
}

interface SeedGroup {
  name: string;
  kind: 'expense' | 'income';
  categories: SeedCategory[];
}

const DEFAULT_GROUPS: SeedGroup[] = [
  {
    name: 'Living',
    kind: 'expense',
    categories: [
      { name: 'Rent / Mortgage', color: '#8C6D46', defaultMonthlyLimitCents: 180000 },
      { name: 'Utilities', color: '#B07D4F', defaultMonthlyLimitCents: 20000 },
      { name: 'Internet & Phone', color: '#6E8898', defaultMonthlyLimitCents: 12000 },
      { name: 'Household Supplies', color: '#9C8978', defaultMonthlyLimitCents: 10000 },
    ],
  },
  {
    name: 'Food & Dining',
    kind: 'expense',
    categories: [
      { name: 'Groceries', color: '#4E8565', defaultMonthlyLimitCents: 50000 },
      { name: 'Dining Out', color: '#C97B4B', defaultMonthlyLimitCents: 25000 },
      { name: 'Coffee & Treats', color: '#A36B4F', defaultMonthlyLimitCents: 6000 },
    ],
  },
  {
    name: 'Transportation',
    kind: 'expense',
    categories: [
      { name: 'Gas & Transit', color: '#5A7D8C', defaultMonthlyLimitCents: 15000 },
      { name: 'Parking & Tolls', color: '#7D8B91', defaultMonthlyLimitCents: 4000 },
    ],
  },
  {
    name: 'Lifestyle',
    kind: 'expense',
    categories: [
      { name: 'Entertainment', color: '#8A6B99', defaultMonthlyLimitCents: 10000 },
      { name: 'Shopping', color: '#C26A5A', defaultMonthlyLimitCents: 15000 },
      { name: 'Health & Wellness', color: '#4C9173', defaultMonthlyLimitCents: 12000 },
      { name: 'Subscriptions', color: '#6B7AA1', defaultMonthlyLimitCents: 6000 },
    ],
  },
  {
    name: 'Sinking Funds',
    kind: 'expense',
    categories: [
      { name: 'Travel', color: '#3E848C', defaultMonthlyLimitCents: 20000, rolloverEnabled: true },
      {
        name: 'Car Maintenance',
        color: '#8C7A5B',
        defaultMonthlyLimitCents: 10000,
        rolloverEnabled: true,
      },
      {
        name: 'Gifts & Holidays',
        color: '#B86B77',
        defaultMonthlyLimitCents: 7500,
        rolloverEnabled: true,
      },
      {
        name: 'Annual Bills',
        color: '#7B746B',
        defaultMonthlyLimitCents: 10000,
        rolloverEnabled: true,
      },
    ],
  },
  {
    name: 'Income',
    kind: 'income',
    categories: [
      { name: 'Salary / Paycheck', color: '#3D7A5A', defaultMonthlyLimitCents: 0 },
      { name: 'Freelance & Side Income', color: '#588B76', defaultMonthlyLimitCents: 0 },
      { name: 'Interest & Refunds', color: '#6C9A8B', defaultMonthlyLimitCents: 0 },
    ],
  },
];

export type SeedableDatabase = Pick<AppDatabase, 'select' | 'insert'>;

export function seedDatabase(db: SeedableDatabase): void {
  // Ensure singleton settings row exists
  const existingSettings = db.select().from(settings).all();
  if (existingSettings.length === 0) {
    db.insert(settings)
      .values({
        id: 1,
        currencyCode: 'USD',
        locale: 'en-US',
        theme: 'system',
      })
      .run();
  }

  // Only seed default categories if no category groups exist yet
  const [{ value: groupCount }] = db.select({ value: count() }).from(categoryGroups).all();
  if (groupCount > 0) return;

  const startMonth = currentYearMonth();

  DEFAULT_GROUPS.forEach((group, groupIdx) => {
    const groupId = crypto.randomUUID();
    db.insert(categoryGroups)
      .values({
        id: groupId,
        name: group.name,
        kind: group.kind,
        sortOrder: groupIdx,
      })
      .run();

    group.categories.forEach((cat, catIdx) => {
      db.insert(categories)
        .values({
          id: crypto.randomUUID(),
          groupId,
          name: cat.name,
          icon: null,
          color: cat.color,
          defaultMonthlyLimitCents: cat.defaultMonthlyLimitCents,
          rolloverEnabled: Boolean(cat.rolloverEnabled),
          rolloverStartMonth: cat.rolloverEnabled ? startMonth : null,
          isArchived: false,
          sortOrder: catIdx,
        })
        .run();
    });
  });
}

export function seedMemberDefaults(db: SeedableDatabase, _memberId: string): void {
  // Currently delegates to idempotent household defaults; Issue #3 will scope
  // seeded settings and starter categories per member_id.
  seedDatabase(db);
}

// Allow running directly via `npm run db:seed`
const isDirectRun =
  process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);

if (isDirectRun) {
  const { db, sqlite } = createDatabase();
  seedDatabase(db);
  sqlite.close();
  console.log('Database seeded successfully.');
}
