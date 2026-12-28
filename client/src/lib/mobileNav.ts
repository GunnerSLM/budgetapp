export type MobileTabId = 'overview' | 'budget' | 'transactions' | 'more';

function firstPathSegment(pathname: string): string {
  const pathOnly = pathname.split(/[?#]/, 1)[0]?.trim() ?? '';
  const segment = pathOnly.replace(/^\/+/, '').split('/', 1)[0] ?? '';
  return segment.toLowerCase();
}

export function resolveMobileTab(pathname: string): MobileTabId {
  switch (firstPathSegment(pathname)) {
    case 'budget':
      return 'budget';
    case 'transactions':
      return 'transactions';
    case 'accounts':
    case 'trends':
    case 'settings':
      return 'more';
    default:
      return 'overview';
  }
}

export function getMobilePageTitle(pathname: string): string {
  switch (firstPathSegment(pathname)) {
    case 'budget':
      return 'Budget';
    case 'transactions':
      return 'Transactions';
    case 'accounts':
      return 'Accounts';
    case 'trends':
      return 'Trends';
    case 'settings':
      return 'Settings';
    default:
      return 'Overview';
  }
}
