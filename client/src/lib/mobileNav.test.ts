import { describe, expect, it } from 'vitest';
import { getMobilePageTitle, resolveMobileTab } from './mobileNav';

describe('resolveMobileTab', () => {
  it('maps primary routes to their corresponding bottom tabs', () => {
    expect(resolveMobileTab('/')).toBe('overview');
    expect(resolveMobileTab('/budget')).toBe('budget');
    expect(resolveMobileTab('/transactions')).toBe('transactions');
  });

  it('maps Accounts, Trends, Settings, and Owner routes to the More bucket', () => {
    expect(resolveMobileTab('/accounts')).toBe('more');
    expect(resolveMobileTab('/trends')).toBe('more');
    expect(resolveMobileTab('/settings')).toBe('more');
    expect(resolveMobileTab('/owner/data')).toBe('more');
  });

  it('normalizes trailing slashes, subpaths, query strings, and hashes', () => {
    expect(resolveMobileTab('/budget/')).toBe('budget');
    expect(resolveMobileTab('/budget?month=2026-04')).toBe('budget');
    expect(resolveMobileTab('/transactions/tx-123#details')).toBe('transactions');
    expect(resolveMobileTab('/accounts/')).toBe('more');
    expect(resolveMobileTab('/trends?months=12')).toBe('more');
    expect(resolveMobileTab('/settings?tab=rules')).toBe('more');
    expect(resolveMobileTab('/unknown-path')).toBe('overview');
    expect(resolveMobileTab('')).toBe('overview');
  });
});

describe('getMobilePageTitle', () => {
  it('returns the display title for every known route and falls back to Overview', () => {
    expect(getMobilePageTitle('/')).toBe('Overview');
    expect(getMobilePageTitle('/budget?month=2026-04')).toBe('Budget');
    expect(getMobilePageTitle('/transactions')).toBe('Transactions');
    expect(getMobilePageTitle('/accounts')).toBe('Accounts');
    expect(getMobilePageTitle('/trends')).toBe('Trends');
    expect(getMobilePageTitle('/settings?tab=household')).toBe('Settings');
    expect(getMobilePageTitle('/owner/data')).toBe('Database Inspector');
    expect(getMobilePageTitle('/unknown')).toBe('Overview');
  });
});
