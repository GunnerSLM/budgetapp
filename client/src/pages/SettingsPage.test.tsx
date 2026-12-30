import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AccountWithBalance,
  CategorizationRuleDetail,
  CategoryGroupWithCategories,
  ImportProfileDetail,
  Member,
  RecurringItemDetail,
  Settings,
} from '@budgetapp/shared';
import { queryKeys } from '../hooks/useApi';
import { SettingsPage } from './SettingsPage';

const ownerMember: Member = {
  id: 'm-owner',
  externalIdentity: 'owner-sub',
  email: 'owner@example.com',
  displayName: 'Alice Owner',
  role: 'owner',
  isActive: true,
  createdAt: '2026-01-01T00:00:00.000Z',
};

const regularMember: Member = {
  id: 'm-member',
  externalIdentity: 'member-sub',
  email: 'member@example.com',
  displayName: 'Bob Member',
  role: 'member',
  isActive: true,
  createdAt: '2026-01-02T00:00:00.000Z',
};

const sampleSettings: Settings = {
  id: 1,
  currencyCode: 'USD',
  locale: 'en-US',
  theme: 'light',
};

const sampleGroups: CategoryGroupWithCategories[] = [
  {
    id: 'grp-living',
    name: 'Living',
    kind: 'expense',
    sortOrder: 0,
    categories: [
      {
        id: 'cat-groceries',
        groupId: 'grp-living',
        name: 'Groceries',
        icon: null,
        color: '#3D7A5A',
        defaultMonthlyLimitCents: 60000,
        rolloverEnabled: true,
        rolloverStartMonth: '2026-01',
        sortOrder: 0,
        isArchived: false,
      },
    ],
  },
];

const sampleRules: CategorizationRuleDetail[] = [
  {
    id: 'rule-tj',
    matchField: 'payee',
    matchType: 'contains',
    pattern: 'TRADER JOE',
    assignCategoryId: 'cat-groceries',
    assignCategoryName: 'Groceries',
    renamePayee: "Trader Joe's",
    priority: 1,
    isActive: true,
  },
];

const sampleAccounts: AccountWithBalance[] = [
  {
    id: 'acc-checking',
    name: 'Checking',
    type: 'checking',
    openingBalanceCents: 100000,
    openingBalanceDate: '2026-01-01',
    balanceCents: 100000,
    lastTransactionDate: null,
    transactionCount: 0,
    isArchived: false,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
];

const sampleRecurring: RecurringItemDetail[] = [
  {
    id: 'rec-rent',
    name: 'Monthly Rent',
    payeePattern: 'LANDLORD',
    amountCents: -180000,
    cadence: 'monthly',
    nextDueDate: '2026-05-01',
    accountId: 'acc-checking',
    accountName: 'Checking',
    categoryId: 'cat-groceries',
    categoryName: 'Groceries',
    isActive: true,
  },
];

const sampleImportProfiles: ImportProfileDetail[] = [
  {
    id: 'prof-chase',
    name: 'Chase Checking CSV',
    accountId: 'acc-checking',
    dateColumn: 'Posting Date',
    payeeColumn: 'Description',
    amountColumn: 'Amount',
    inflowColumn: null,
    outflowColumn: null,
    dateFormat: 'MM/DD/YYYY',
    invertSign: false,
    skipRows: 0,
  },
];

function renderSettings(
  initialEntry: string,
  seed: (qc: QueryClient) => void = () => {},
): { html: string; qc: QueryClient } {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  seed(qc);

  const html = renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <SettingsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );

  return { html, qc };
}

function registeredQueryKeys(qc: QueryClient): string[] {
  return qc
    .getQueryCache()
    .getAll()
    .map((q) => JSON.stringify(q.queryKey));
}

describe('SettingsPage tab routing and isolation', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  it('defaults to Categories for missing or unknown ?tab= and avoids eager queries for inactive tabs', () => {
    for (const url of ['/settings', '/settings?tab=nonexistent']) {
      const { html, qc } = renderSettings(url, (client) => {
        client.setQueryData(queryKeys.settings, sampleSettings);
        client.setQueryData(queryKeys.categories.list(false), sampleGroups);
      });

      expect(html).toContain('role="tablist"');
      expect(html).toContain('aria-label="Settings sections"');
      expect(html).toMatch(
        /<button\b[^>]*id="settings-tab-categories"[^>]*role="tab"[^>]*aria-selected="true"[^>]*aria-controls="settings-panel-categories"[^>]*>Categories<\/button>/,
      );
      expect(html).toMatch(
        /<button\b[^>]*id="settings-tab-rules"[^>]*role="tab"[^>]*aria-selected="false"[^>]*>Rules<\/button>/,
      );
      expect(html).toContain('role="tabpanel"');
      expect(html).toContain('aria-labelledby="settings-tab-categories"');
      expect(html).toContain('Groceries');
      expect(html).toContain('$600.00 / mo');

      const registered = registeredQueryKeys(qc);
      expect(registered).toContain(JSON.stringify(queryKeys.categories.list(false)));
      expect(registered).not.toContain(JSON.stringify(queryKeys.rules));
      expect(registered).not.toContain(JSON.stringify(queryKeys.recurring));
      expect(registered).not.toContain(JSON.stringify(queryKeys.importProfiles));
      expect(registered).not.toContain(JSON.stringify(queryKeys.me));
      expect(registered).not.toContain(JSON.stringify(queryKeys.owner.members));
    }
  });

  it('mounts only the Rules tab when ?tab=rules is active', () => {
    const { html, qc } = renderSettings('/settings?tab=rules', (client) => {
      client.setQueryData(queryKeys.rules, sampleRules);
      client.setQueryData(queryKeys.categories.list(false), sampleGroups);
    });

    expect(html).toMatch(
      /<button\b[^>]*id="settings-tab-rules"[^>]*role="tab"[^>]*aria-selected="true"[^>]*>Rules<\/button>/,
    );
    expect(html).toContain('aria-labelledby="settings-tab-rules"');
    expect(html).toContain('TRADER JOE');
    expect(html).toContain('Apply to Uncategorized');

    const registered = registeredQueryKeys(qc);
    expect(registered).toContain(JSON.stringify(queryKeys.rules));
    expect(registered).not.toContain(JSON.stringify(queryKeys.recurring));
    expect(registered).not.toContain(JSON.stringify(queryKeys.importProfiles));
    expect(registered).not.toContain(JSON.stringify(queryKeys.me));
    expect(registered).not.toContain(JSON.stringify(queryKeys.owner.members));
  });

  it('mounts only the Recurring tab when ?tab=recurring is active', () => {
    const { html, qc } = renderSettings('/settings?tab=recurring', (client) => {
      client.setQueryData(queryKeys.settings, sampleSettings);
      client.setQueryData(queryKeys.recurring, sampleRecurring);
      client.setQueryData(queryKeys.accounts.list(false), sampleAccounts);
      client.setQueryData(queryKeys.categories.list(false), sampleGroups);
    });

    expect(html).toMatch(
      /<button\b[^>]*id="settings-tab-recurring"[^>]*role="tab"[^>]*aria-selected="true"[^>]*>Recurring<\/button>/,
    );
    expect(html).toContain('aria-labelledby="settings-tab-recurring"');
    expect(html).toContain('Monthly Rent');
    expect(html).toContain('-$1,800.00');

    const registered = registeredQueryKeys(qc);
    expect(registered).toContain(JSON.stringify(queryKeys.recurring));
    expect(registered).not.toContain(JSON.stringify(queryKeys.rules));
    expect(registered).not.toContain(JSON.stringify(queryKeys.importProfiles));
    expect(registered).not.toContain(JSON.stringify(queryKeys.me));
    expect(registered).not.toContain(JSON.stringify(queryKeys.owner.members));
  });

  it('mounts only the Preferences & Imports tab when ?tab=preferences is active', () => {
    const { html, qc } = renderSettings('/settings?tab=preferences', (client) => {
      client.setQueryData(queryKeys.settings, sampleSettings);
      client.setQueryData(queryKeys.importProfiles, sampleImportProfiles);
    });

    expect(html).toMatch(
      /<button\b[^>]*id="settings-tab-preferences"[^>]*role="tab"[^>]*aria-selected="true"[^>]*>Preferences &amp; Imports<\/button>/,
    );
    expect(html).toContain('aria-labelledby="settings-tab-preferences"');
    expect(html).toContain('Display Preferences');
    expect(html).toContain('Chase Checking CSV');

    const registered = registeredQueryKeys(qc);
    expect(registered).toContain(JSON.stringify(queryKeys.importProfiles));
    expect(registered).not.toContain(JSON.stringify(queryKeys.rules));
    expect(registered).not.toContain(JSON.stringify(queryKeys.recurring));
    expect(registered).not.toContain(JSON.stringify(queryKeys.me));
    expect(registered).not.toContain(JSON.stringify(queryKeys.owner.members));
  });

  it('gates Owner-only Household controls and queries on Owner role', () => {
    const { html: ownerHtml } = renderSettings('/settings?tab=household', (client) => {
      client.setQueryData(queryKeys.me, ownerMember);
      client.setQueryData(queryKeys.settings, sampleSettings);
      client.setQueryData(queryKeys.owner.members, [ownerMember, regularMember]);
    });

    expect(ownerHtml).toMatch(
      /<button\b[^>]*id="settings-tab-household"[^>]*role="tab"[^>]*aria-selected="true"[^>]*>Household<\/button>/,
    );
    expect(ownerHtml).toContain('aria-labelledby="settings-tab-household"');
    expect(ownerHtml).toContain('Alice Owner');
    expect(ownerHtml).toContain('Household Members');
    expect(ownerHtml).toContain('Bob Member');
    expect(ownerHtml).toContain('Download database backup');
    expect(ownerHtml).toContain('/owner/data');

    const { html: memberHtml, qc: memberQc } = renderSettings(
      '/settings?tab=household',
      (client) => {
        client.setQueryData(queryKeys.me, regularMember);
        client.setQueryData(queryKeys.settings, sampleSettings);
      },
    );

    expect(memberHtml).toContain('Bob Member');
    expect(memberHtml).not.toContain('Household Members');
    expect(memberHtml).not.toContain('Download database backup');
    expect(memberHtml).not.toContain('/owner/data');

    const registered = registeredQueryKeys(memberQc);
    expect(registered).not.toContain(JSON.stringify(queryKeys.owner.members));
    expect(registered).not.toContain(JSON.stringify(queryKeys.rules));
    expect(registered).not.toContain(JSON.stringify(queryKeys.recurring));
    expect(registered).not.toContain(JSON.stringify(queryKeys.importProfiles));
  });

  it('omits the Household tab and Owner controls in demo mode and falls back from ?tab=household to Categories', () => {
    vi.stubEnv('VITE_DEMO_MODE', 'true');

    const { html, qc } = renderSettings('/settings?tab=household', (client) => {
      client.setQueryData(queryKeys.me, ownerMember);
      client.setQueryData(queryKeys.settings, sampleSettings);
      client.setQueryData(queryKeys.categories.list(false), sampleGroups);
      client.setQueryData(queryKeys.owner.members, [ownerMember, regularMember]);
    });

    expect(html).not.toContain('settings-tab-household');
    expect(html).not.toContain('>Household<');
    expect(html).not.toContain('Household Members');
    expect(html).not.toContain('Download database backup');
    expect(html).not.toContain('/owner/data');

    expect(html).toMatch(
      /<button\b[^>]*id="settings-tab-categories"[^>]*role="tab"[^>]*aria-selected="true"[^>]*aria-controls="settings-panel-categories"[^>]*>Categories<\/button>/,
    );
    expect(html).toContain('aria-labelledby="settings-tab-categories"');
    expect(html).toContain('Groceries');

    const registered = registeredQueryKeys(qc);
    expect(registered).toContain(JSON.stringify(queryKeys.categories.list(false)));
  });
});
