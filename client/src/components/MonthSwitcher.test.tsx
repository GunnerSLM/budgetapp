import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MonthSwitcher } from './MonthSwitcher';

function extractButtons(html: string): string[] {
  return html.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? [];
}

describe('MonthSwitcher mobile ergonomics', () => {
  it('gives prev, next, and "This month" controls >= 44px mobile touch targets and allows clean wrapping', () => {
    const html = renderToStaticMarkup(
      <MonthSwitcher month="2025-01" onChange={() => {}} locale="en-US" />,
    );

    expect(html).toContain('flex-wrap');

    const buttons = extractButtons(html);
    const prevBtn = buttons.find((b) => b.includes('aria-label="Previous month"'));
    const nextBtn = buttons.find((b) => b.includes('aria-label="Next month"'));
    const todayBtn = buttons.find((b) => b.includes('This month'));

    expect(prevBtn).toBeDefined();
    expect(nextBtn).toBeDefined();
    expect(todayBtn).toBeDefined();

    // Mobile >= 44px touch targets (h-11 w-11 or min-h-[44px])
    expect(prevBtn).toMatch(/h-11|min-h-\[44px\]/);
    expect(prevBtn).toMatch(/w-11|min-w-\[44px\]/);
    expect(nextBtn).toMatch(/h-11|min-h-\[44px\]/);
    expect(nextBtn).toMatch(/w-11|min-w-\[44px\]/);
    expect(todayBtn).toMatch(/min-h-\[44px\]|h-11/);
  });
});
