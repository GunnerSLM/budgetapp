import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ToastStack } from './ToastProvider';

describe('ToastStack mobile clearance', () => {
  it('renders nothing when there are no active toasts', () => {
    expect(renderToStaticMarkup(<ToastStack toasts={[]} onDismiss={() => {}} />)).toBe('');
  });

  it('positions toasts above the mobile bottom tab bar and safe-area inset while staying bottom-right on md+', () => {
    const html = renderToStaticMarkup(
      <ToastStack
        toasts={[
          { id: 1, message: 'Transaction saved', tone: 'success' },
          { id: 2, message: 'Unable to save', tone: 'error' },
        ]}
        onDismiss={() => {}}
      />,
    );

    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('role="status"');
    expect(html).toContain('role="alert"');
    expect(html).toContain('Transaction saved');
    expect(html).toContain('Unable to save');

    // Mobile clearance above the fixed 4rem bottom tab bar + safe-area inset
    expect(html).toMatch(/bottom-\[calc\([^)]+env\(safe-area-inset-bottom\)\)\]/);
    // Desktop bottom-right placement
    expect(html).toContain('md:bottom-4');
    expect(html).toContain('md:right-4');
  });
});
