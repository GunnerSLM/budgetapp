import type { CategoryGroupWithCategories } from '@budgetapp/shared';
import type { DemoRouteHandler, DemoState } from '../types';

function listCategoryGroupsWithCategories(
  state: DemoState,
  includeArchived: boolean,
): CategoryGroupWithCategories[] {
  const groups = [...state.categoryGroups].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
  );

  return groups.map((group) => ({
    ...group,
    categories: state.categories
      .filter((c) => c.groupId === group.id && (includeArchived || !c.isArchived))
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
      .map((c) => ({ ...c })),
  }));
}

export const categoryHandlers: DemoRouteHandler[] = [
  {
    method: 'GET',
    pattern: /^\/categories$/,
    handle(ctx, req) {
      const includeArchived = req.query.get('includeArchived') === 'true';
      return listCategoryGroupsWithCategories(ctx.store.getState(), includeArchived);
    },
  },
];
