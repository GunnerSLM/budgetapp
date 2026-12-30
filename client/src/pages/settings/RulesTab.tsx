import { useState } from 'react';
import { Pencil, Plus, Sparkles } from 'lucide-react';
import type { CategorizationRuleDetail } from '@budgetapp/shared';
import { useApplyRules, useCategories, useRules } from '../../hooks/useApi';
import { RuleModal } from '../../components/RuleModal';
import { Badge, Button, Card, QueryErrorState } from '../../components/ui';
import { PageSkeleton } from '../../components/Skeletons';
import { useToast } from '../../components/ToastProvider';

export function RulesTab() {
  const { showToast } = useToast();
  const { data: groups = [] } = useCategories(false);
  const { data: rules = [], isLoading, isError, error, refetch } = useRules();
  const applyRules = useApplyRules();

  const [applyBanner, setApplyBanner] = useState<string | null>(null);
  const [ruleModalOpen, setRuleModalOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<CategorizationRuleDetail | null>(null);

  const handleApplyRules = async () => {
    setApplyBanner(null);
    try {
      const res = await applyRules.mutateAsync();
      setApplyBanner(
        res.updatedCount === 0
          ? 'No uncategorized transactions matched your active rules.'
          : `Updated ${res.updatedCount} uncategorized transaction${res.updatedCount === 1 ? '' : 's'}.`,
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to apply rules');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-ink-muted">
          Rules run automatically during CSV/OFX imports and can be applied to uncategorized
          transactions anytime.
        </p>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <Button
            variant="secondary"
            size="sm"
            className="flex-1 min-h-[44px] sm:flex-initial sm:min-h-0"
            onClick={handleApplyRules}
            disabled={applyRules.isPending || rules.length === 0}
          >
            <Sparkles className="h-3.5 w-3.5 text-sage" />
            {applyRules.isPending ? 'Applying...' : 'Apply to Uncategorized'}
          </Button>
          <Button
            size="sm"
            className="flex-1 min-h-[44px] sm:flex-initial sm:min-h-0"
            onClick={() => {
              setEditingRule(null);
              setRuleModalOpen(true);
            }}
          >
            <Plus className="h-4 w-4" />
            New Rule
          </Button>
        </div>
      </div>

      {applyBanner && (
        <div className="rounded-xl bg-sage-soft px-4 py-2.5 text-xs font-medium text-sage">
          {applyBanner}
        </div>
      )}

      {isError ? (
        <QueryErrorState
          title="Could not load rules"
          error={error}
          onRetry={() => refetch()}
        />
      ) : isLoading ? (
        <PageSkeleton cards={0} rows={4} />
      ) : rules.length === 0 ? (
        <Card className="p-8 text-center">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-sage-soft text-sage mb-3">
            <Sparkles className="h-5 w-5" />
          </div>
          <h3 className="text-sm font-semibold text-ink">No auto-categorization rules yet</h3>
          <p className="text-xs text-ink-muted mt-1 max-w-sm mx-auto">
            Create rules like &ldquo;if payee contains TRADER JOE → Groceries&rdquo; to save time on
            every import.
          </p>
        </Card>
      ) : (
        <Card className="divide-y divide-border-soft overflow-hidden">
          {rules.map((rule) => (
            <div
              key={rule.id}
              className={`flex items-center justify-between gap-3 px-4 py-3.5 sm:px-5 ${
                rule.isActive ? '' : 'opacity-55'
              }`}
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="text-xs text-ink-muted uppercase tracking-wide">
                    {rule.matchField} {rule.matchType.replace('_', ' ')}
                  </span>
                  <code className="break-all rounded-lg bg-surface-subtle px-2 py-0.5 text-xs font-semibold text-ink">
                    {rule.pattern}
                  </code>
                  {!rule.isActive && <Badge>Paused</Badge>}
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                  {rule.assignCategoryName && (
                    <span>
                      Category: <strong className="text-ink">{rule.assignCategoryName}</strong>
                    </span>
                  )}
                  {rule.renamePayee && (
                    <span>
                      Rename to: <strong className="text-ink">{rule.renamePayee}</strong>
                    </span>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setEditingRule(rule);
                  setRuleModalOpen(true);
                }}
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ink-muted hover:bg-surface-subtle hover:text-ink cursor-pointer sm:h-auto sm:w-auto sm:rounded-lg sm:p-1.5"
                aria-label={`Edit rule matching ${rule.pattern}`}
              >
                <Pencil className="h-4 w-4" />
              </button>
            </div>
          ))}
        </Card>
      )}

      <RuleModal
        open={ruleModalOpen}
        onClose={() => setRuleModalOpen(false)}
        groups={groups}
        rule={editingRule}
      />
    </div>
  );
}
