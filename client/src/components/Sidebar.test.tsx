import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Member } from '@budgetapp/shared';
import { Sidebar } from './Sidebar';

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

function renderSidebar(member?: Member | null, initialPath = '/'): string {
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={[initialPath]}>
      <Sidebar
        member={member}
        onOpenQuickAdd={() => {}}
        isDark={false}
        onToggleTheme={() => {}}
      />
    </MemoryRouter>,
  );
}

describe('Sidebar Member and Owner orientation', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('displays the signed-in Member display name instead of "Local personal ledger"', () => {
    const html = renderSidebar(regularMember);

    expect(html).toContain('Bob Member');
    expect(html).not.toContain('Local personal ledger');
  });

  it('shows a Database Inspector quick-link to /owner/data for the Owner outside Demo Mode', () => {
    const html = renderSidebar(ownerMember);

    expect(html).toContain('Alice Owner');
    expect(html).toContain('href="/owner/data"');
    expect(html).toContain('Database Inspector');
  });

  it('hides the Owner Database Inspector link for non-Owner Members', () => {
    const html = renderSidebar(regularMember);

    expect(html).not.toContain('href="/owner/data"');
    expect(html).not.toContain('Database Inspector');
  });

  it('hides the Owner Database Inspector link in Demo Mode even when Member role is owner', () => {
    vi.stubEnv('VITE_DEMO_MODE', 'true');
    const html = renderSidebar(ownerMember);

    expect(html).toContain('Alice Owner');
    expect(html).not.toContain('href="/owner/data"');
    expect(html).not.toContain('Database Inspector');
  });
});
