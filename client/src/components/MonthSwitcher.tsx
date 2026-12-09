import { ChevronLeft, ChevronRight } from 'lucide-react';
import { addMonths, currentYearMonth, formatYearMonth } from '@budgetapp/shared';

export function MonthSwitcher({
  month,
  onChange,
  locale = 'en-US',
}: {
  month: string;
  onChange: (nextMonth: string) => void;
  locale?: string;
}) {
  const isCurrent = month === currentYearMonth();

  return (
    <div className="inline-flex items-center gap-1.5">
      <div className="inline-flex items-center rounded-xl border border-border-soft bg-surface p-1">
        <button
          type="button"
          onClick={() => onChange(addMonths(month, -1))}
          className="rounded-lg p-1.5 text-ink-muted hover:bg-surface-subtle hover:text-ink cursor-pointer"
          aria-label="Previous month"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <span className="min-w-[140px] px-2 text-center text-sm font-semibold text-ink">
          {formatYearMonth(month, locale)}
        </span>
        <button
          type="button"
          onClick={() => onChange(addMonths(month, 1))}
          className="rounded-lg p-1.5 text-ink-muted hover:bg-surface-subtle hover:text-ink cursor-pointer"
          aria-label="Next month"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>

      {!isCurrent && (
        <button
          type="button"
          onClick={() => onChange(currentYearMonth())}
          className="rounded-xl px-2.5 py-1.5 text-xs font-medium text-sage hover:bg-sage-soft cursor-pointer transition-colors"
        >
          This month
        </button>
      )}
    </div>
  );
}
