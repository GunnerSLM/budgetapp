import { useState } from 'react';
import { FolderPlus, Pencil, Plus, RefreshCw } from 'lucide-react';
import {
  formatCents,
  type Category,
  type CategoryGroupWithCategories,
} from '@budgetapp/shared';
import { useCategories, useSettings } from '../../hooks/useApi';
import { CategoryModal } from '../../components/CategoryModal';
import { CategoryGroupModal } from '../../components/CategoryGroupModal';
import { Badge, Button, Card, DEFAULT_CATEGORY_COLOR, QueryErrorState } from '../../components/ui';
import { PageSkeleton } from '../../components/Skeletons';

export function CategoriesTab() {
  const { data: settings } = useSettings();
  const { data: groups = [], isLoading, isError, error, refetch } = useCategories(false);

  const [catModalOpen, setCatModalOpen] = useState(false);
  const [editingCat, setEditingCat] = useState<Category | null>(null);
  const [defaultGroupId, setDefaultGroupId] = useState<string | undefined>(undefined);

  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<CategoryGroupWithCategories | null>(null);

  const currency = settings?.currencyCode ?? 'USD';
  const locale = settings?.locale ?? 'en-US';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-ink-muted">
          Customize expense groups, default monthly limits, and rollover sinking funds.
        </p>
        <Button
          variant="secondary"
          size="sm"
          className="w-full min-h-[44px] sm:w-auto sm:min-h-0"
          onClick={() => {
            setEditingGroup(null);
            setGroupModalOpen(true);
          }}
        >
          <FolderPlus className="h-4 w-4" />
          New Group
        </Button>
      </div>

      {isError ? (
        <QueryErrorState
          title="Could not load categories"
          error={error}
          onRetry={() => refetch()}
        />
      ) : isLoading ? (
        <PageSkeleton cards={0} rows={4} />
      ) : (
        <div className="space-y-4">
          {groups.map((group) => (
            <Card key={group.id} className="overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-soft bg-surface-subtle/40 px-4 py-2.5 sm:px-5 sm:py-3">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <h3 className="text-sm font-semibold text-ink break-words">{group.name}</h3>
                  <Badge tone={group.kind === 'income' ? 'sage' : 'neutral'}>{group.kind}</Badge>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingGroup(group);
                      setGroupModalOpen(true);
                    }}
                    className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-ink-muted hover:bg-surface-subtle hover:text-ink cursor-pointer sm:h-auto sm:w-auto sm:rounded-lg sm:p-1"
                    aria-label={`Edit ${group.name} group`}
                  >
                    <Pencil className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setEditingCat(null);
                    setDefaultGroupId(group.id);
                    setCatModalOpen(true);
                  }}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-xl px-3 py-2 text-xs font-medium text-sage hover:bg-sage-soft cursor-pointer sm:min-h-0 sm:rounded-lg sm:px-2 sm:py-1"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Category
                </button>
              </div>

              {group.categories.length === 0 ? (
                <div className="px-4 py-4 sm:px-5 text-xs text-ink-muted">No categories yet.</div>
              ) : (
                <div className="divide-y divide-border-soft">
                  {group.categories.map((cat) => (
                    <div
                      key={cat.id}
                      className="flex items-center justify-between gap-3 px-4 py-2.5 sm:px-5 sm:py-3 text-sm"
                    >
                      <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: cat.color ?? DEFAULT_CATEGORY_COLOR }}
                        />
                        <span className="font-medium text-ink break-words">{cat.name}</span>
                        {cat.rolloverEnabled && (
                          <Badge tone="sage">
                            <RefreshCw className="h-2.5 w-2.5" />
                            Rollover
                          </Badge>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-2 sm:gap-3">
                        {group.kind === 'expense' && (
                          <span className="text-xs text-ink-muted tabular-nums">
                            {formatCents(cat.defaultMonthlyLimitCents, currency, locale)} / mo
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setEditingCat(cat);
                            setDefaultGroupId(cat.groupId);
                            setCatModalOpen(true);
                          }}
                          className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-ink-muted hover:bg-surface-subtle hover:text-ink cursor-pointer sm:h-auto sm:w-auto sm:rounded-lg sm:p-1.5"
                          aria-label={`Edit ${cat.name} category`}
                        >
                          <Pencil className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          ))}
        </div>
      )}

      <CategoryModal
        open={catModalOpen}
        onClose={() => setCatModalOpen(false)}
        groups={groups}
        category={editingCat}
        defaultGroupId={defaultGroupId}
      />

      <CategoryGroupModal
        open={groupModalOpen}
        onClose={() => setGroupModalOpen(false)}
        group={editingGroup}
      />
    </div>
  );
}
