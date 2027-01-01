import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ShortcutsModal } from './ShortcutsModal';

describe('ShortcutsModal', () => {
  it('renders nothing when closed', () => {
    const html = renderToStaticMarkup(<ShortcutsModal open={false} onClose={() => {}} />);
    expect(html).toBe('');
  });

  it('renders an accessible modal listing all keyboard shortcuts when open', () => {
    const html = renderToStaticMarkup(<ShortcutsModal open={true} onClose={() => {}} />);

    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('data-overlay-open="true"');
    expect(html).toContain('Keyboard Shortcuts');
    expect(html).toContain('<kbd');
    expect(html).toContain('Add transaction');
    expect(html).toContain('Focus search');
    expect(html).toContain('Previous month');
    expect(html).toContain('Next month');
    expect(html).toContain('Show keyboard shortcuts');
  });
});
