import { describe, expect, it } from 'vitest';
import {
  KEYBOARD_SHORTCUTS,
  isEditableElement,
  resolveKeyboardShortcut,
  type KeyboardShortcutEvent,
} from './keyboardShortcuts';

function makeKeyEvent(overrides: Partial<KeyboardShortcutEvent> = {}): KeyboardShortcutEvent {
  return {
    key: '',
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    repeat: false,
    target: { tagName: 'BODY', isContentEditable: false },
    ...overrides,
  };
}

describe('isEditableElement', () => {
  it('detects input, textarea, select, and contentEditable elements', () => {
    expect(isEditableElement({ tagName: 'INPUT' })).toBe(true);
    expect(isEditableElement({ tagName: 'TEXTAREA' })).toBe(true);
    expect(isEditableElement({ tagName: 'SELECT' })).toBe(true);
    expect(isEditableElement({ tagName: 'input' })).toBe(true);
    expect(isEditableElement({ tagName: 'DIV', isContentEditable: true })).toBe(true);
    expect(
      isEditableElement({
        tagName: 'SPAN',
        isContentEditable: false,
        closest: (selector: string) => (selector.includes('contenteditable') ? {} : null),
      }),
    ).toBe(true);
  });

  it('returns false for non-editable targets and null', () => {
    expect(isEditableElement(null)).toBe(false);
    expect(isEditableElement({ tagName: 'BODY', isContentEditable: false })).toBe(false);
    expect(isEditableElement({ tagName: 'BUTTON', isContentEditable: false })).toBe(false);
  });
});

describe('resolveKeyboardShortcut', () => {
  it('resolves global n and ? shortcuts across routes', () => {
    expect(
      resolveKeyboardShortcut(makeKeyEvent({ key: 'n' }), {
        pathname: '/',
        hasOpenOverlay: false,
      }),
    ).toBe('quick-add');

    expect(
      resolveKeyboardShortcut(makeKeyEvent({ key: '?', shiftKey: true }), {
        pathname: '/settings',
        hasOpenOverlay: false,
      }),
    ).toBe('open-shortcuts-help');
  });

  it('resolves / only on Transactions', () => {
    expect(
      resolveKeyboardShortcut(makeKeyEvent({ key: '/' }), {
        pathname: '/transactions',
        hasOpenOverlay: false,
      }),
    ).toBe('focus-transactions-search');

    expect(
      resolveKeyboardShortcut(makeKeyEvent({ key: '/' }), {
        pathname: '/',
        hasOpenOverlay: false,
      }),
    ).toBeNull();

    expect(
      resolveKeyboardShortcut(makeKeyEvent({ key: '/' }), {
        pathname: '/budget',
        hasOpenOverlay: false,
      }),
    ).toBeNull();
  });

  it('resolves [ and ] only on Overview and Budget', () => {
    expect(
      resolveKeyboardShortcut(makeKeyEvent({ key: '[' }), {
        pathname: '/',
        hasOpenOverlay: false,
      }),
    ).toBe('prev-month');

    expect(
      resolveKeyboardShortcut(makeKeyEvent({ key: ']' }), {
        pathname: '/',
        hasOpenOverlay: false,
      }),
    ).toBe('next-month');

    expect(
      resolveKeyboardShortcut(makeKeyEvent({ key: '[' }), {
        pathname: '/budget',
        hasOpenOverlay: false,
      }),
    ).toBe('prev-month');

    expect(
      resolveKeyboardShortcut(makeKeyEvent({ key: ']' }), {
        pathname: '/budget',
        hasOpenOverlay: false,
      }),
    ).toBe('next-month');

    expect(
      resolveKeyboardShortcut(makeKeyEvent({ key: '[' }), {
        pathname: '/transactions',
        hasOpenOverlay: false,
      }),
    ).toBeNull();

    expect(
      resolveKeyboardShortcut(makeKeyEvent({ key: ']' }), {
        pathname: '/trends',
        hasOpenOverlay: false,
      }),
    ).toBeNull();
  });

  it('blocks all shortcuts when an overlay is open', () => {
    for (const [key, pathname] of [
      ['n', '/'],
      ['?', '/'],
      ['/', '/transactions'],
      ['[', '/'],
      [']', '/budget'],
    ] as const) {
      expect(
        resolveKeyboardShortcut(makeKeyEvent({ key }), {
          pathname,
          hasOpenOverlay: true,
        }),
      ).toBeNull();
    }
  });

  it('blocks all shortcuts when typing in editable form controls or contentEditable', () => {
    const editableTargets = [
      { tagName: 'INPUT' },
      { tagName: 'TEXTAREA' },
      { tagName: 'SELECT' },
      { tagName: 'DIV', isContentEditable: true },
    ];

    for (const target of editableTargets) {
      expect(
        resolveKeyboardShortcut(makeKeyEvent({ key: 'n', target }), {
          pathname: '/',
          hasOpenOverlay: false,
        }),
      ).toBeNull();
      expect(
        resolveKeyboardShortcut(makeKeyEvent({ key: '/', target }), {
          pathname: '/transactions',
          hasOpenOverlay: false,
        }),
      ).toBeNull();
      expect(
        resolveKeyboardShortcut(makeKeyEvent({ key: '[', target }), {
          pathname: '/budget',
          hasOpenOverlay: false,
        }),
      ).toBeNull();
      expect(
        resolveKeyboardShortcut(makeKeyEvent({ key: '?', shiftKey: true, target }), {
          pathname: '/',
          hasOpenOverlay: false,
        }),
      ).toBeNull();
    }
  });

  it('blocks shortcuts with modifier keys or key repeat', () => {
    expect(
      resolveKeyboardShortcut(makeKeyEvent({ key: 'n', metaKey: true }), {
        pathname: '/',
        hasOpenOverlay: false,
      }),
    ).toBeNull();
    expect(
      resolveKeyboardShortcut(makeKeyEvent({ key: '/', ctrlKey: true }), {
        pathname: '/transactions',
        hasOpenOverlay: false,
      }),
    ).toBeNull();
    expect(
      resolveKeyboardShortcut(makeKeyEvent({ key: '[', altKey: true }), {
        pathname: '/budget',
        hasOpenOverlay: false,
      }),
    ).toBeNull();
    expect(
      resolveKeyboardShortcut(makeKeyEvent({ key: ']', repeat: true }), {
        pathname: '/',
        hasOpenOverlay: false,
      }),
    ).toBeNull();
  });

  it('documents every supported shortcut in KEYBOARD_SHORTCUTS', () => {
    const keys = KEYBOARD_SHORTCUTS.map((s) => s.key);
    expect(keys).toContain('N');
    expect(keys).toContain('/');
    expect(keys).toContain('[');
    expect(keys).toContain(']');
    expect(keys).toContain('?');
  });
});
