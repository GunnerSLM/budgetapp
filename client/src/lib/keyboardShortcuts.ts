export type KeyboardShortcutAction =
  | 'quick-add'
  | 'open-shortcuts-help'
  | 'focus-transactions-search'
  | 'prev-month'
  | 'next-month';

export interface KeyboardShortcutTarget {
  tagName?: string;
  isContentEditable?: boolean;
  closest?: (selector: string) => unknown;
}

export interface KeyboardShortcutEvent {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  repeat: boolean;
  target: KeyboardShortcutTarget | EventTarget | null;
}

export interface ShortcutDefinition {
  key: string;
  description: string;
  scope: string;
}

export const KEYBOARD_SHORTCUTS: readonly ShortcutDefinition[] = [
  { key: 'N', description: 'Add transaction', scope: 'Anywhere' },
  { key: '/', description: 'Focus search', scope: 'Transactions' },
  { key: '[', description: 'Previous month', scope: 'Overview & Budget' },
  { key: ']', description: 'Next month', scope: 'Overview & Budget' },
  { key: '?', description: 'Show keyboard shortcuts', scope: 'Anywhere' },
  { key: 'Esc', description: 'Close open modal or drawer', scope: 'Overlays' },
];

const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
const CONTENT_EDITABLE_SELECTOR =
  '[contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]';

export function isEditableElement(target: KeyboardShortcutTarget | EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const candidate = target as KeyboardShortcutTarget;
  if (typeof candidate.tagName === 'string' && EDITABLE_TAGS.has(candidate.tagName.toUpperCase())) {
    return true;
  }
  if (candidate.isContentEditable === true) {
    return true;
  }
  if (typeof candidate.closest === 'function' && candidate.closest(CONTENT_EDITABLE_SELECTOR)) {
    return true;
  }
  return false;
}

export function hasOpenOverlay(): boolean {
  if (typeof document === 'undefined') return false;
  return Boolean(document.querySelector('[data-overlay-open="true"]'));
}

function normalizePathname(pathname: string): string {
  const pathOnly = pathname.split(/[?#]/, 1)[0]?.trim() ?? '/';
  if (pathOnly.length > 1 && pathOnly.endsWith('/')) {
    return pathOnly.slice(0, -1);
  }
  return pathOnly || '/';
}

export function resolveKeyboardShortcut(
  event: KeyboardShortcutEvent,
  context: { pathname: string; hasOpenOverlay: boolean },
): KeyboardShortcutAction | null {
  if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) {
    return null;
  }
  if (isEditableElement(event.target)) {
    return null;
  }
  if (context.hasOpenOverlay) {
    return null;
  }

  const pathname = normalizePathname(context.pathname);

  if (event.key === '?') {
    return 'open-shortcuts-help';
  }
  if (event.key.toLowerCase() === 'n') {
    return 'quick-add';
  }
  if (event.key === '/' && (pathname === '/transactions' || pathname.startsWith('/transactions/'))) {
    return 'focus-transactions-search';
  }
  if (pathname === '/' || pathname === '/budget' || pathname.startsWith('/budget/')) {
    if (event.key === '[') return 'prev-month';
    if (event.key === ']') return 'next-month';
  }

  return null;
}
