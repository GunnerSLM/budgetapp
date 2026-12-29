import { useState } from 'react';
import { CalendarClock, Check, Pencil, Plus } from 'lucide-react';
import {
  formatCents,
  formatDisplayDate,
  type RecurringItemDetail,
} from '@budgetapp/shared';
import { useAccounts, useCategories, useRecurring, useSettings } from '../../hooks/useApi';
import { useRecurringLogger } from '../../hooks/useRecurringLogger';
import { RecurringModal } from '../../components/RecurringModal';
import { Badge, Button, Card, QueryErrorState } from '../../components/ui';
import { PageSkeleton } from '../../components/Skeletons';

export function RecurringTab() {
  const { data: settings } = useSettings();
  const { data: accounts = [] } = useAccounts(false);
  const { data: groups = [] } = useCategories(false);
  const { data: recurring = [], isLoading, isError, error, refetch } = useRecurring();
  const { loggingId, logItem } = useRecurringLogger();

  const [recModalOpen, setRecModalOpen] = useState(false);
  const [editingRec, setEditingRec] = useState<RecurringItemDetail | null>(null);

  const currency = settings?.currencyCode ?? 'USD';
  const locale = settings?.locale ?? 'en-US';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-ink-muted">
          Track expected recurring bills and paychecks. They appear on Overview with one-click
          logging and auto-match on CSV/OFX import.
        </p>
        <Button
          size="sm"
          className="w-full min-h-[44px] sm:w-auto sm:min-h-0"
          disabled={accounts.length === 0}
          onClick={() => {
            setEditingRec(null);
            setRecModalOpen(true);
          }}
        >
          <Plus className="h-4 w-4" />
          New Recurring Item
        </Button>
      </div>

      {isError ? (
        <QueryErrorState
          title="Could not load recurring items"
          error={error}
          onRetry={() => refetch()}
        />
      ) : isLoading ? (
        <PageSkeleton cards={0} rows={4} />
      ) : recurring.length === 0 ? (
        <Card className="p-8 text-center">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-sage-soft text-sage mb-3">
            <CalendarClock className="h-5 w-5" />
          </div>
          <h3 className="text-sm font-semibold text-ink">No recurring bills or income</h3>
          <p className="text-xs text-ink-muted mt-1 max-w-sm mx-auto">
            Add rent, subscriptions, utilities, or paychecks to see upcoming reminders on your
            Overview screen.
          </p>
        </Card>
      ) : (
        <Card className="divide-y divide-border-soft overflow-hidden">
          {recurring.map((item) => (
            <div
              key={item.id}
              className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5 ${
                item.isActive ? '' : 'opacity-55'
              }`}
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-ink">{item.name}</span>
                  <Badge>{item.cadence}</Badge>
                  {item.categoryName && <Badge>{item.categoryName}</Badge>}
                  {!item.isActive && <Badge tone="amber">Paused</Badge>}
                </div>
                <div className="mt-0.5 text-xs text-ink-muted break-words">
                  Next due {formatDisplayDate(item.nextDueDate, locale)}
                  {item.accountName ? ` · ${item.accountName}` : ''} · Match keyword:{' '}
                  <code className="break-all">{item.payeePattern}</code>
                </div>
              </div>

              <div className="flex w-full items-center justify-between gap-2 sm:w-auto sm:justify-end">
                <span
                  className={`text-sm font-semibold tabular-nums mr-1 ${
                    item.amountCents > 0 ? 'text-sage' : 'text-ink'
                  }`}
                >
                  {formatCents(item.amountCents, currency, locale, { showSign: true })}
                </span>
                <div className="flex items-center gap-1.5 sm:gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    className="min-h-[44px] sm:min-h-0"
                    disabled={loggingId === item.id}
                    onClick={() => void logItem(item)}
                  >
                    <Check className="h-3.5 w-3.5 text-sage" />
                    Log
                  </Button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingRec(item);
                      setRecModalOpen(true);
                    }}
                    className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ink-muted hover:bg-surface-subtle hover:text-ink cursor-pointer sm:h-auto sm:w-auto sm:rounded-lg sm:p-1.5"
                    aria-label={`Edit recurring item ${item.name}`}
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </Card>
      )}

      <RecurringModal
        open={recModalOpen}
        onClose={() => setRecModalOpen(false)}
        accounts={accounts}
        groups={groups}
        item={editingRec}
      />
    </div>
  );
}
