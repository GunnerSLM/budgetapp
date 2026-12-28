import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ConfirmDialog, Drawer, Modal } from './ui';

describe('Modal mobile bottom-sheet presentation', () => {
  it('renders nothing when closed', () => {
    const html = renderToStaticMarkup(
      <Modal open={false} onClose={() => {}} title="Hidden">
        <p>Body</p>
      </Modal>,
    );
    expect(html).toBe('');
  });

  it('renders as a scrollable bottom sheet with dvh and safe-area padding on mobile while staying centered on sm+', () => {
    const html = renderToStaticMarkup(
      <Modal open={true} onClose={() => {}} title="Add Transaction" subtitle="Quick entry">
        <form>
          <button type="submit">Save</button>
        </form>
      </Modal>,
    );

    // Overlay accessibility contract
    expect(html).toContain('data-overlay-open="true"');
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-labelledby=');

    // Bottom sheet on mobile, centered dialog on sm+
    expect(html).toContain('items-end');
    expect(html).toContain('sm:items-center');
    expect(html).toContain('rounded-t-2xl');
    expect(html).toContain('sm:rounded-2xl');

    // 100dvh-safe height, internal scrolling, and safe-area bottom padding
    expect(html).toMatch(/max-h-\[\d+dvh\]/);
    expect(html).toContain('overflow-y-auto');
    expect(html).toContain('env(safe-area-inset-bottom)');
  });
});

describe('ConfirmDialog', () => {
  it('inherits Modal bottom-sheet layout and overlay accessibility attributes', () => {
    const html = renderToStaticMarkup(
      <ConfirmDialog
        open={true}
        onClose={() => {}}
        onConfirm={() => {}}
        title="Delete transaction?"
        message="This cannot be undone."
      />,
    );

    expect(html).toContain('data-overlay-open="true"');
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('items-end');
    expect(html).toContain('sm:items-center');
    expect(html).toContain('env(safe-area-inset-bottom)');
  });
});

describe('Drawer', () => {
  it('uses 100dvh-safe height, scrollable body, safe-area bottom padding, and overlay accessibility attributes', () => {
    const html = renderToStaticMarkup(
      <Drawer open={true} onClose={() => {}} title="Edit Transaction">
        <p>Details</p>
      </Drawer>,
    );

    expect(html).toContain('data-overlay-open="true"');
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('h-[100dvh]');
    expect(html).toContain('overflow-y-auto');
    expect(html).toContain('env(safe-area-inset-bottom)');
  });
});
