import React, { useEffect, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import {
  centsToInputString,
  currentYearMonth,
  parseCurrencyToCents,
  type Category,
  type CategoryGroupWithCategories,
} from '@budgetapp/shared';
import { useCreateCategory, useDeleteCategory, useUpdateCategory } from '../hooks/useApi';
import { Button, ConfirmDialog, Input, Label, Modal, Select } from './ui';

const COLOR_SWATCHES = [
  '#4E8565',
  '#3E848C',
  '#5A7D8C',
  '#6B7AA1',
  '#8A6B99',
  '#C26A5A',
  '#C97B4B',
  '#B07D4F',
  '#8C6D46',
  '#7B746B',
];

export function CategoryModal({
  open,
  onClose,
  groups,
  category,
  defaultGroupId,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  groups: CategoryGroupWithCategories[];
  category?: Category | null;
  defaultGroupId?: string;
  onCreated?: (created: Category) => void;
}) {
  const createCategory = useCreateCategory();
  const updateCategory = useUpdateCategory();
  const deleteCategory = useDeleteCategory();

  const [name, setName] = useState('');
  const [groupId, setGroupId] = useState('');
  const [color, setColor] = useState(COLOR_SWATCHES[0]);
  const [defaultLimit, setDefaultLimit] = useState('0.00');
  const [rolloverEnabled, setRolloverEnabled] = useState(false);
  const [rolloverStartMonth, setRolloverStartMonth] = useState(currentYearMonth());
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const wasOpenRef = useRef(false);
  const lastCatIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      lastCatIdRef.current = null;
      return;
    }
    const catId = category?.id ?? null;
    if (!wasOpenRef.current || lastCatIdRef.current !== catId) {
      wasOpenRef.current = true;
      lastCatIdRef.current = catId;
      if (category) {
        setName(category.name);
        setGroupId(category.groupId);
        setColor(category.color ?? COLOR_SWATCHES[0]);
        setDefaultLimit(centsToInputString(category.defaultMonthlyLimitCents));
        setRolloverEnabled(category.rolloverEnabled);
        setRolloverStartMonth(category.rolloverStartMonth ?? currentYearMonth());
      } else {
        setName('');
        setGroupId(defaultGroupId ?? groups[0]?.id ?? '');
        setColor(COLOR_SWATCHES[0]);
        setDefaultLimit('0.00');
        setRolloverEnabled(false);
        setRolloverStartMonth(currentYearMonth());
      }
      setConfirmDeleteOpen(false);
      setError(null);
    }
  }, [open, category, defaultGroupId, groups]);

  useEffect(() => {
    if (!open || groups.length === 0) return;
    setGroupId((prev) => prev || defaultGroupId || groups[0]?.id || '');
  }, [open, groups, defaultGroupId]);

  const selectedGroup = groups.find((g) => g.id === groupId);
  const isIncome = selectedGroup?.kind === 'income';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const limitCents = parseCurrencyToCents(defaultLimit);
    if (limitCents === null || limitCents < 0) {
      setError('Please enter a valid non-negative monthly limit.');
      return;
    }

    try {
      if (category) {
        await updateCategory.mutateAsync({
          id: category.id,
          input: {
            name: name.trim(),
            groupId,
            color,
            defaultMonthlyLimitCents: isIncome ? 0 : limitCents,
            rolloverEnabled: isIncome ? false : rolloverEnabled,
            rolloverStartMonth: !isIncome && rolloverEnabled ? rolloverStartMonth : null,
          },
        });
      } else {
        const created = await createCategory.mutateAsync({
          name: name.trim(),
          groupId,
          color,
          defaultMonthlyLimitCents: isIncome ? 0 : limitCents,
          rolloverEnabled: isIncome ? false : rolloverEnabled,
          rolloverStartMonth: !isIncome && rolloverEnabled ? rolloverStartMonth : null,
        });
        onCreated?.(created);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save category');
    }
  };

  const handleDelete = async () => {
    if (!category) return;
    try {
      await deleteCategory.mutateAsync(category.id);
      setConfirmDeleteOpen(false);
      onClose();
    } catch (err) {
      setConfirmDeleteOpen(false);
      setError(err instanceof Error ? err.message : 'Failed to delete category');
    }
  };

  const isPending = createCategory.isPending || updateCategory.isPending;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={category ? 'Edit Category' : 'Add Category'}
      subtitle="Configure monthly budget limits and optional sinking-fund rollover."
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <Label htmlFor="cat-name">Category Name</Label>
          <Input
            id="cat-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g., Groceries, Travel, Gym"
            required
            autoFocus
          />
        </div>

        <div>
          <Label htmlFor="cat-group">Group</Label>
          <Select id="cat-group" value={groupId} onChange={(e) => setGroupId(e.target.value)}>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name} ({g.kind})
              </option>
            ))}
          </Select>
        </div>

        {!isIncome && (
          <>
            <div>
              <Label htmlFor="cat-limit">Default Monthly Limit</Label>
              <Input
                id="cat-limit"
                inputMode="decimal"
                value={defaultLimit}
                onChange={(e) => setDefaultLimit(e.target.value)}
                placeholder="0.00"
                className="tabular-nums"
              />
            </div>

            <div className="rounded-xl border border-border-soft bg-surface-subtle/60 p-3.5 space-y-3">
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={rolloverEnabled}
                  onChange={(e) => setRolloverEnabled(e.target.checked)}
                  className="mt-0.5 rounded border-border-soft accent-sage"
                />
                <div>
                  <div className="text-sm font-medium text-ink">Enable Rollover (Sinking Fund)</div>
                  <div className="text-xs text-ink-muted mt-0.5">
                    Unspent budget carries forward into future months—ideal for travel, annual
                    bills, or maintenance.
                  </div>
                </div>
              </label>

              {rolloverEnabled && (
                <div>
                  <Label htmlFor="cat-rollover-start">Rollover Start Month</Label>
                  <Input
                    id="cat-rollover-start"
                    type="month"
                    value={rolloverStartMonth}
                    onChange={(e) => setRolloverStartMonth(e.target.value)}
                    required
                  />
                </div>
              )}
            </div>
          </>
        )}

        <div>
          <Label>Accent Color</Label>
          <div className="flex flex-wrap gap-2">
            {COLOR_SWATCHES.map((swatch) => (
              <button
                key={swatch}
                type="button"
                onClick={() => setColor(swatch)}
                className={`h-7 w-7 rounded-full transition-transform cursor-pointer ${
                  color === swatch ? 'ring-2 ring-offset-2 ring-ink scale-105' : 'hover:scale-105'
                }`}
                style={{ backgroundColor: swatch }}
                aria-label={`Select color ${swatch}`}
              />
            ))}
          </div>
        </div>

        {error && (
          <div className="rounded-xl bg-terracotta-soft px-3.5 py-2.5 text-xs text-terracotta">
            {error}
          </div>
        )}

        <div className="flex items-center justify-between pt-2">
          {category ? (
            <Button
              variant="danger"
              onClick={() => setConfirmDeleteOpen(true)}
              disabled={deleteCategory.isPending}
            >
              <Trash2 className="h-4 w-4" />
              Delete
            </Button>
          ) : (
            <div />
          )}
          <div className="flex gap-2">
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={isPending}>
              {isPending ? 'Saving...' : category ? 'Save Changes' : 'Create Category'}
            </Button>
          </div>
        </div>
      </form>

      <ConfirmDialog
        open={confirmDeleteOpen}
        onClose={() => setConfirmDeleteOpen(false)}
        onConfirm={handleDelete}
        title="Delete category?"
        message={`Delete category "${category?.name ?? ''}"? Transactions using it will become uncategorized.`}
        confirmLabel="Delete Category"
        isPending={deleteCategory.isPending}
      />
    </Modal>
  );
}
