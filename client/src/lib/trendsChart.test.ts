import { describe, expect, it } from 'vitest';
import {
  formatCompactAxis,
  formatShortMonth,
  getTrendsChartLayout,
} from './trendsChart';

describe('formatShortMonth', () => {
  it('formats YYYY-MM as short month name', () => {
    expect(formatShortMonth('2026-03', 'en-US')).toBe('Mar');
  });

  it('includes 2-digit year when includeYear is true', () => {
    expect(formatShortMonth('2026-03', 'en-US', true)).toBe('Mar 26');
  });

  it('returns the original input when yearMonth is malformed', () => {
    expect(formatShortMonth('invalid', 'en-US')).toBe('invalid');
  });
});

describe('formatCompactAxis', () => {
  it('formats amounts under 1,000 without decimals', () => {
    expect(formatCompactAxis(45000, 'USD', 'en-US')).toBe('$450');
  });

  it('formats amounts at or above 1,000 in compact notation', () => {
    expect(formatCompactAxis(150000, 'USD', 'en-US')).toBe('$1.5K');
  });

  it('formats negative amounts in compact notation', () => {
    expect(formatCompactAxis(-250000, 'USD', 'en-US')).toBe('-$2.5K');
  });
});

describe('getTrendsChartLayout', () => {
  it('preserves standard desktop geometry', () => {
    expect(getTrendsChartLayout({ isCompact: false, windowMonths: 6 })).toEqual({
      yAxisWidth: 64,
      tickFontSize: 12,
      xAxisMinTickGap: 12,
      maxBarSize: 28,
      cartesianMargin: { top: 8, right: 8, left: 0, bottom: 0 },
      pieInnerRadius: 62,
      pieOuterRadius: 94,
    });
  });

  it('tightens axis widths, font sizes, and pie radii on compact viewports', () => {
    const compact6 = getTrendsChartLayout({ isCompact: true, windowMonths: 6 });
    expect(compact6.yAxisWidth).toBeLessThan(64);
    expect(compact6.tickFontSize).toBeLessThan(12);
    expect(compact6.pieOuterRadius).toBeLessThan(94);
    expect(compact6.xAxisMinTickGap).toBeGreaterThanOrEqual(16);
  });

  it('increases tick gap and narrows bars for 12-month compact charts to prevent label overlap', () => {
    const compact6 = getTrendsChartLayout({ isCompact: true, windowMonths: 6 });
    const compact12 = getTrendsChartLayout({ isCompact: true, windowMonths: 12 });
    expect(compact12.xAxisMinTickGap).toBeGreaterThan(compact6.xAxisMinTickGap);
    expect(compact12.maxBarSize).toBeLessThan(compact6.maxBarSize);
  });
});
