import React from 'react';
import type { CategoryGroupWithCategories } from '@budgetapp/shared';
import { Select } from './ui';

export function CategorySelect({
  groups,
  value,
  onChange,
  emptyLabel = 'Uncategorized',
  showEmptyOption = true,
  ...props
}: Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'children'> & {
  groups: CategoryGroupWithCategories[];
  emptyLabel?: string;
  showEmptyOption?: boolean;
}) {
  const nonEmptyGroups = groups.filter((g) => g.categories.length > 0);
  return (
    <Select value={value} onChange={onChange} {...props}>
      {showEmptyOption && <option value="">{emptyLabel}</option>}
      {nonEmptyGroups.map((group) => (
        <optgroup key={group.id} label={group.name}>
          {group.categories.map((cat) => (
            <option key={cat.id} value={cat.id}>
              {cat.name}
            </option>
          ))}
        </optgroup>
      ))}
    </Select>
  );
}
