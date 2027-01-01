import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { addMonths, currentYearMonth, formatYearMonth } from '@budgetapp/shared';
import { hasOpenOverlay, resolveKeyboardShortcut } from '../lib/keyboardShortcuts';

export function MonthSwitcher({
  month,
  onChange,
  locale = 'en-US',
}: {
  month: string;
  onChange: (nextMonth: string) => void;
  locale?: string;
}) {
  const location = useLocation();
  const isCurrent = month === currentYearMonth();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const action = resolveKeyboardShortcut(e, {
        pathname: location.pathname,
        hasOpenOverlay: hasOpenOverlay(),
      });
      if (action === 'prev-month') {
        e.preventDefault();
        onChange(addMonths(month, -1));
      } else if (action === 'next-month') {
        e.preventDefault();
        onChange(addMonths(month, 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [location.pathname, month, onChange]);

  return (
    <div className="flex w-full flex-wrap items-center gap-1.5 sm:inline-flex sm:w-auto">
      <div className="flex flex-1 items-center justify-between rounded-xl border border-border-soft bg-surface p-1 sm:inline-flex sm:flex-initial sm:justify-start">
        <button
          type="button"
          onClick={() => onChange(addMonths(month, -1))}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-ink-muted hover:bg-surface-subtle hover:text-ink cursor-pointer sm:h-auto sm:w-auto sm:p-1.5"
          aria-label="Previous month"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <span className="min-w-0 flex-1 truncate px-2 text-center text-sm font-semibold text-ink sm:flex-initial sm:min-w-[140px]">
          {formatYearMonth(month, locale)}
        </span>
        <button
          type="button"
          onClick={() => onChange(addMonths(month, 1))}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-ink-muted hover:bg-surface-subtle hover:text-ink cursor-pointer sm:h-auto sm:w-auto sm:p-1.5"
          aria-label="Next month"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>

      {!isCurrent && (
        <button
          type="button"
          onClick={() => onChange(currentYearMonth())}
          className="inline-flex min-h-[44px] items-center rounded-xl px-3 py-2 text-xs font-medium text-sage hover:bg-sage-soft cursor-pointer transition-colors sm:min-h-0 sm:px-2.5 sm:py-1.5"
        >
          This month
        </button>
      )}
    </div>
  );
}
