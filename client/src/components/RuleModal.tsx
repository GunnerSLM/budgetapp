import React, { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import type {
  CategorizationRuleDetail,
  CategoryGroupWithCategories,
  RuleMatchField,
  RuleMatchType,
} from '@budgetapp/shared';
import { useCreateRule, useDeleteRule, useUpdateRule } from '../hooks/useApi';
import { Button, ConfirmDialog, Input, Label, Modal, Select } from './ui';
import { CategorySelect } from './CategorySelect';

export function RuleModal({
  open,
  onClose,
  groups,
  rule,
  initialPattern = '',
  initialCategoryId = '',
}: {
  open: boolean;
  onClose: () => void;
  groups: CategoryGroupWithCategories[];
  rule?: CategorizationRuleDetail | null;
  initialPattern?: string;
  initialCategoryId?: string;
}) {
  const createRule = useCreateRule();
  const updateRule = useUpdateRule();
  const deleteRule = useDeleteRule();

  const [matchField, setMatchField] = useState<RuleMatchField>('payee');
  const [matchType, setMatchType] = useState<RuleMatchType>('contains');
  const [pattern, setPattern] = useState('');
  const [assignCategoryId, setAssignCategoryId] = useState('');
  const [renamePayee, setRenamePayee] = useState('');
  const [priority, setPriority] = useState('0');
  const [isActive, setIsActive] = useState(true);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (rule) {
      setMatchField(rule.matchField);
      setMatchType(rule.matchType);
      setPattern(rule.pattern);
      setAssignCategoryId(rule.assignCategoryId ?? '');
      setRenamePayee(rule.renamePayee ?? '');
      setPriority(String(rule.priority));
      setIsActive(rule.isActive);
    } else {
      setMatchField('payee');
      setMatchType('contains');
      setPattern(initialPattern);
      setAssignCategoryId(initialCategoryId);
      setRenamePayee('');
      setPriority('0');
      setIsActive(true);
    }
    setError(null);
  }, [open, rule, initialPattern, initialCategoryId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    try {
      const payload = {
        matchField,
        matchType,
        pattern: pattern.trim(),
        assignCategoryId: assignCategoryId || null,
        renamePayee: renamePayee.trim() || null,
        priority: Number(priority) || 0,
        isActive,
      };
      if (rule) {
        await updateRule.mutateAsync({ id: rule.id, input: payload });
      } else {
        await createRule.mutateAsync(payload);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save rule');
    }
  };

  const handleDelete = async () => {
    if (!rule) return;
    try {
      await deleteRule.mutateAsync(rule.id);
      setConfirmDeleteOpen(false);
      onClose();
    } catch (err) {
      setConfirmDeleteOpen(false);
      setError(err instanceof Error ? err.message : 'Failed to delete rule');
    }
  };

  const isPending = createRule.isPending || updateRule.isPending;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={rule ? 'Edit Categorization Rule' : 'New Categorization Rule'}
      subtitle="Automatically assign categories and clean up messy bank payee names."
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="rule-field">When Field</Label>
            <Select
              id="rule-field"
              value={matchField}
              onChange={(e) => setMatchField(e.target.value as RuleMatchField)}
            >
              <option value="payee">Payee</option>
              <option value="notes">Notes</option>
            </Select>
          </div>
          <div>
            <Label htmlFor="rule-match-type">Match Type</Label>
            <Select
              id="rule-match-type"
              value={matchType}
              onChange={(e) => setMatchType(e.target.value as RuleMatchType)}
            >
              <option value="contains">Contains</option>
              <option value="starts_with">Starts with</option>
              <option value="exact">Exact match</option>
              <option value="regex">Regex</option>
            </Select>
          </div>
        </div>

        <div>
          <Label htmlFor="rule-pattern">Match Pattern (case-insensitive)</Label>
          <Input
            id="rule-pattern"
            value={pattern}
            onChange={(e) => setPattern(e.target.value)}
            placeholder="e.g., TRADER JOE, AMZN MKTP, UBER"
            required
            autoFocus
          />
        </div>

        <div>
          <Label htmlFor="rule-cat">Assign Category</Label>
          <CategorySelect
            id="rule-cat"
            groups={groups}
            emptyLabel="Don't change category"
            value={assignCategoryId}
            onChange={(e) => setAssignCategoryId(e.target.value)}
          />
        </div>

        <div className="grid grid-cols-[1fr_100px] gap-3">
          <div>
            <Label htmlFor="rule-rename">Rename Payee To (optional)</Label>
            <Input
              id="rule-rename"
              value={renamePayee}
              onChange={(e) => setRenamePayee(e.target.value)}
              placeholder="e.g., Trader Joes"
            />
          </div>
          <div>
            <Label htmlFor="rule-prio">Priority</Label>
            <Input
              id="rule-prio"
              type="number"
              value={priority}
              onChange={(e) => setPriority(e.target.value)}
              className="tabular-nums"
            />
          </div>
        </div>

        <label className="inline-flex items-center gap-2 text-xs text-ink cursor-pointer">
          <input
            type="checkbox"
            checked={isActive}
            onChange={(e) => setIsActive(e.target.checked)}
            className="accent-sage"
          />
          Rule active
        </label>

        {error && (
          <div className="rounded-xl bg-terracotta-soft px-3.5 py-2.5 text-xs text-terracotta">
            {error}
          </div>
        )}

        <div className="flex items-center justify-between pt-2">
          {rule ? (
            <Button
              variant="danger"
              onClick={() => setConfirmDeleteOpen(true)}
              disabled={deleteRule.isPending}
            >
              <Trash2 className="h-4 w-4" /> Delete
            </Button>
          ) : (
            <div />
          )}
          <div className="flex gap-2">
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={isPending}>
              {isPending ? 'Saving...' : rule ? 'Save Rule' : 'Create Rule'}
            </Button>
          </div>
        </div>
      </form>

      <ConfirmDialog
        open={confirmDeleteOpen}
        onClose={() => setConfirmDeleteOpen(false)}
        onConfirm={handleDelete}
        title="Delete categorization rule?"
        message={`Delete rule matching "${rule?.pattern ?? ''}"?`}
        confirmLabel="Delete Rule"
        isPending={deleteRule.isPending}
      />
    </Modal>
  );
}
