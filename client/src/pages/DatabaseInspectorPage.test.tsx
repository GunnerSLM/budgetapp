import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import type {
  DatabaseInspectorOverview,
  DatabaseInspectorTableResponse,
  Member,
  Settings,
} from '@budgetapp/shared';
import { DatabaseInspectorPage } from './DatabaseInspectorPage';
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

const sampleOverview: DatabaseInspectorOverview = {
  databaseSizeBytes: 65536,
  journalMode: 'wal',
  migrationsCount: 4,
  latestMigration: { id: 4, hash: 'abc123def456', createdAt: 1735689600000 },
  migrations: [{ id: 4, hash: 'abc123def456', createdAt: 1735689600000 }],
  tables: [
    {
      name: 'transactions',
      rowCount: 2,
      columns: [
        { name: 'id', kind: 'id', nullable: false, primaryKey: true },
        { name: 'payee', kind: 'text', nullable: false, primaryKey: false },
        { name: 'amount_cents', kind: 'cents', nullable: false, primaryKey: false },
        {
          name: 'category_id',
          kind: 'id',
          nullable: true,
          primaryKey: false,
          referencesTable: 'categories',
        },
        { name: 'notes', kind: 'text', nullable: true, primaryKey: false },
      ],
    },
    {
      name: 'members',
      rowCount: 2,
      columns: [{ name: 'id', kind: 'id', nullable: false, primaryKey: true }],
    },
  ],
  members: [
    { id: 'm-owner', displayName: 'Alice Owner', role: 'owner', isActive: true },
    { id: 'm-member', displayName: 'Bob Member', role: 'member', isActive: true },
  ],
};

const sampleTableResponse: DatabaseInspectorTableResponse = {
  table: 'transactions',
  columns: sampleOverview.tables[0]!.columns,
  rows: [
    {
      id: 'tx-1',
      payee: 'Corner Market',
      amount_cents: -4250,
      category_id: 'cat-1',
      notes: null,
    },
  ],
  total: 1,
  limit: 50,
  offset: 0,
  sortBy: 'date',
  sortDir: 'desc',
  lookups: {
    categories: { 'cat-1': 'Groceries' },
  },
};

function renderPage(me: Member, initialEntry = '/admin/data') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(['me'], me);
  qc.setQueryData(['settings'], sampleSettings);
  qc.setQueryData(['admin-database-overview'], sampleOverview);
  qc.setQueryData(
    [
      'admin-database-table',
      'transactions',
      {
        limit: 50,
        offset: 0,
        sortBy: undefined,
        sortDir: undefined,
        memberId: undefined,
        search: undefined,
      },
    ],
    sampleTableResponse,
  );

  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/" element={<div data-testid="overview-home">Overview Home</div>} />
          <Route path="/admin/data" element={<DatabaseInspectorPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('DatabaseInspectorPage', () => {
  it('silently redirects non-Owner Members to Overview', () => {
    const html = renderPage(regularMember);
    expect(html).not.toContain('Database Inspector');
    expect(html).not.toContain('Corner Market');
  });

  it('renders database metadata, table list, and raw SQLite cell values for the Owner', () => {
    const html = renderPage(ownerMember, '/admin/data');
    expect(html).toContain('Database Inspector');
    expect(html).toContain('Read-only');
    expect(html).toContain('64.0 KB');
    expect(html).toContain('wal');
    expect(html).toContain('Corner Market');
    expect(html).toContain('-4250');
    expect(html).toContain('NULL');
    expect(html).toContain('/settings?tab=household');
  });

  it('renders formatted currency and resolved FK names when mode=readable', () => {
    const html = renderPage(ownerMember, '/admin/data?mode=readable');
    expect(html).toContain('-$42.50');
    expect(html).toContain('Groceries');
    expect(html).toContain('cat-1');
  });

  it('shows the Database Inspector link in Settings Household tab only for the Owner', () => {
    const renderSettings = (me: Member) => {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      qc.setQueryData(['me'], me);
      qc.setQueryData(['settings'], sampleSettings);
      qc.setQueryData(['categories', { includeArchived: true }], []);
      qc.setQueryData(['accounts', { includeArchived: true }], []);
      qc.setQueryData(['rules'], []);
      qc.setQueryData(['recurring'], []);
      qc.setQueryData(['import-profiles'], []);
      qc.setQueryData(['admin-members'], [ownerMember, regularMember]);

      return renderToStaticMarkup(
        <QueryClientProvider client={qc}>
          <MemoryRouter initialEntries={['/settings?tab=household']}>
            <SettingsPage />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    };

    const ownerHtml = renderSettings(ownerMember);
    expect(ownerHtml).toContain('/admin/data');
    expect(ownerHtml).toContain('Open Database Inspector');

    const memberHtml = renderSettings(regularMember);
    expect(memberHtml).not.toContain('/admin/data');
    expect(memberHtml).not.toContain('Open Database Inspector');
  });
});
