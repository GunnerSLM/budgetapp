export type MobileTabId = 'overview' | 'budget' | 'transactions' | 'more';

interface MobileRouteMeta {
  tab: MobileTabId;
  title: string;
}

const DEFAULT_ROUTE_META: MobileRouteMeta = { tab: 'overview', title: 'Overview' };

const ROUTE_META: Record<string, MobileRouteMeta> = {
  budget: { tab: 'budget', title: 'Budget' },
  transactions: { tab: 'transactions', title: 'Transactions' },
  accounts: { tab: 'more', title: 'Accounts' },
  trends: { tab: 'more', title: 'Trends' },
  settings: { tab: 'more', title: 'Settings' },
  owner: { tab: 'more', title: 'Database Inspector' },
};

function firstPathSegment(pathname: string): string {
  const pathOnly = pathname.split(/[?#]/, 1)[0]?.trim() ?? '';
  const segment = pathOnly.replace(/^\/+/, '').split('/', 1)[0] ?? '';
  return segment.toLowerCase();
}

function resolveRouteMeta(pathname: string): MobileRouteMeta {
  const segment = firstPathSegment(pathname);
  return Object.hasOwn(ROUTE_META, segment) ? ROUTE_META[segment] : DEFAULT_ROUTE_META;
}

export function resolveMobileTab(pathname: string): MobileTabId {
  return resolveRouteMeta(pathname).tab;
}

export function getMobilePageTitle(pathname: string): string {
  return resolveRouteMeta(pathname).title;
}
