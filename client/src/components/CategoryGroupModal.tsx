import React, { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import type { CategoryGroupWithCategories, CategoryKind } from '@budgetapp/shared';
import {
  useCreateCategoryGroup,
  useDeleteCategoryGroup,
  useUpdateCategoryGroup,
} from '../hooks/useApi';
import { Button, ConfirmDialog, Input, Label, Modal, Select } from './ui';

export function CategoryGroupModal({
  open,
  onClose,
  group,
}: {
  open: boolean;
  onClose: () => void;
  group?: CategoryGroupWithCategories | null;
}) {
  const createGroup = useCreateCategoryGroup();
  const updateGroup = useUpdateCategoryGroup();
  const deleteGroup = useDeleteCategoryGroup();

  const [name, setName] = useState('');
  const [kind, setKind] = useState<CategoryKind>('expense');
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (group) {
      setName(group.name);
      setKind(group.kind);
    } else {
      setName('');
      setKind('expense');
    }
    setError(null);
  }, [open, group]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      if (group) {
        await updateGroup.mutateAsync({ id: group.id, input: { name: name.trim() } });
      } else {
        await createGroup.mutateAsync({ name: name.trim(), kind });
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save category group');
    }
  };

  const handleDelete = async () => {
    if (!group) return;
    try {
      await deleteGroup.mutateAsync(group.id);
      setConfirmDeleteOpen(false);
      onClose();
    } catch (err) {
      setConfirmDeleteOpen(false);
      setError(err instanceof Error ? err.message : 'Failed to delete group');
    }
  };

  const isPending = createGroup.isPending || updateGroup.isPending;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={group ? 'Edit Category Group' : 'New Category Group'}
      subtitle="Organize your budget categories into clear sections."
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <Label htmlFor="grp-name">Group Name</Label>
          <Input
            id="grp-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g., Housing, Food & Dining, Sinking Funds"
            required
            autoFocus
          />
        </div>

        {!group && (
          <div>
            <Label htmlFor="grp-kind">Group Type</Label>
            <Select
              id="grp-kind"
              value={kind}
              onChange={(e) => setKind(e.target.value as CategoryKind)}
            >
              <option value="expense">Expense</option>
              <option value="income">Income</option>
            </Select>
          </div>
        )}

        {error && (
          <div className="rounded-xl bg-terracotta-soft px-3.5 py-2.5 text-xs text-terracotta">
            {error}
          </div>
        )}

        <div className="flex items-center justify-between pt-2">
          {group ? (
            <Button
              variant="danger"
              onClick={() => setConfirmDeleteOpen(true)}
              disabled={deleteGroup.isPending}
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
              {isPending ? 'Saving...' : group ? 'Save Changes' : 'Create Group'}
            </Button>
          </div>
        </div>
      </form>

      <ConfirmDialog
        open={confirmDeleteOpen}
        onClose={() => setConfirmDeleteOpen(false)}
        onConfirm={handleDelete}
        title="Delete category group?"
        message={`Delete group "${group?.name ?? ''}" and its ${group?.categories.length ?? 0} category(ies)?`}
        confirmLabel="Delete Group"
        isPending={deleteGroup.isPending}
      />
    </Modal>
  );
}
