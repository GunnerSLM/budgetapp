import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import {
  buildTransactionsCsvFilename,
  todayIsoDate,
  type AccountWithBalance,
  type BulkTransactionsInput,
  type BulkTransactionsResult,
  type CategorizationRuleDetail,
  type Category,
  type CategoryGroupWithCategories,
  type CreateAccountInput,
  type CreateCategoryGroupInput,
  type CreateCategoryInput,
  type CreateImportProfileInput,
  type CreateRecurringInput,
  type CreateRuleInput,
  type CreateTransactionInput,
  type DatabaseInspectorOverview,
  type DatabaseInspectorTableName,
  type DatabaseInspectorTableQuery,
  type DatabaseInspectorTableResponse,
  type ImportCommitRequest,
  type ImportPreviewRequest,
  type ImportPreviewResponse,
  type ImportProfileDetail,
  type ListTransactionsResponse,
  type LogRecurringInput,
  type Member,
  type MonthlyBudgetResponse,
  type OverviewResponse,
  type PayeeSuggestion,
  type RecurringItemDetail,
  type SetMonthlyBudgetInput,
  type Settings,
  type TransactionDetail,
  type TrendsResponse,
  type UpdateAccountInput,
  type UpdateCategoryGroupInput,
  type UpdateCategoryInput,
  type UpdateMemberInput,
  type UpdateRecurringInput,
  type UpdateRuleInput,
  type UpdateSettingsInput,
  type UpdateTransactionInput,
} from '@budgetapp/shared';
import { downloadFile, request } from '../lib/api';
import type { TransactionFilterFields } from '../lib/transactionFilters';

export const queryKeys = {
  me: ['me'] as const,
  settings: ['settings'] as const,
  accounts: {
    all: ['accounts'] as const,
    list: (includeArchived: boolean) => ['accounts', { includeArchived }] as const,
  },
  categories: {
    all: ['categories'] as const,
    list: (includeArchived: boolean) => ['categories', { includeArchived }] as const,
  },
  budgets: {
    all: ['budget'] as const,
    month: (month: string) => ['budget', month] as const,
  },
  overview: {
    all: ['overview'] as const,
    month: (month: string) => ['overview', month] as const,
  },
  trends: {
    all: ['trends'] as const,
    range: (months: 6 | 12, endMonth?: string) =>
      ['trends', months, endMonth ?? 'current'] as const,
  },
  transactions: {
    all: ['transactions'] as const,
    infinite: (filters: TransactionFilterFields, pageSize: number) =>
      ['transactions', 'infinite', filters, pageSize] as const,
    payees: (search: string, limit: number) =>
      ['transactions', 'payees', { search, limit }] as const,
  },
  rules: ['rules'] as const,
  recurring: ['recurring'] as const,
  importProfiles: ['import-profiles'] as const,
  owner: {
    members: ['owner-members'] as const,
    databaseOverview: ['owner-database-overview'] as const,
    databaseTable: (table: DatabaseInspectorTableName, params: DatabaseInspectorTableQuery) =>
      ['owner-database-table', table, params] as const,
  },
};

export function invalidateFinancialViews(qc: QueryClient) {
  return Promise.all([
    qc.invalidateQueries({ queryKey: queryKeys.transactions.all }),
    qc.invalidateQueries({ queryKey: queryKeys.accounts.all }),
    qc.invalidateQueries({ queryKey: queryKeys.budgets.all }),
    qc.invalidateQueries({ queryKey: queryKeys.overview.all }),
    qc.invalidateQueries({ queryKey: queryKeys.trends.all }),
    qc.invalidateQueries({ queryKey: queryKeys.recurring }),
  ]);
}

export function invalidateCategoryViews(qc: QueryClient) {
  return Promise.all([
    qc.invalidateQueries({ queryKey: queryKeys.categories.all }),
    invalidateFinancialViews(qc),
  ]);
}

export function invalidateBudgetViews(qc: QueryClient) {
  return Promise.all([
    qc.invalidateQueries({ queryKey: queryKeys.budgets.all }),
    qc.invalidateQueries({ queryKey: queryKeys.categories.all }),
    qc.invalidateQueries({ queryKey: queryKeys.overview.all }),
    qc.invalidateQueries({ queryKey: queryKeys.trends.all }),
  ]);
}

export function invalidateRecurringViews(qc: QueryClient) {
  return Promise.all([
    qc.invalidateQueries({ queryKey: queryKeys.recurring }),
    qc.invalidateQueries({ queryKey: queryKeys.overview.all }),
  ]);
}

function buildQueryString(entries: Array<[string, string | number | boolean | undefined]>): string {
  const params = new URLSearchParams();
  for (const [key, value] of entries) {
    if (value !== undefined && value !== false && value !== '') {
      params.set(key, String(value));
    }
  }
  return params.toString();
}

// --- Session & Household Owner ---

export function useMe() {
  return useQuery({
    queryKey: queryKeys.me,
    queryFn: () => request<Member>('/api/me'),
  });
}

export function useOwnerMembers(enabled = true) {
  return useQuery({
    queryKey: queryKeys.owner.members,
    queryFn: () => request<Member[]>('/api/owner/members'),
    enabled,
  });
}

export function useOwnerDatabaseOverview(enabled = true) {
  return useQuery({
    queryKey: queryKeys.owner.databaseOverview,
    queryFn: () => request<DatabaseInspectorOverview>('/api/owner/data/overview'),
    enabled,
  });
}

export function useOwnerDatabaseTable(
  table: DatabaseInspectorTableName,
  params: DatabaseInspectorTableQuery,
  enabled = true,
) {
  return useQuery({
    queryKey: queryKeys.owner.databaseTable(table, params),
    queryFn: () => {
      const qs = buildQueryString([
        ['limit', params.limit],
        ['offset', params.offset],
        ['sortBy', params.sortBy],
        ['sortDir', params.sortDir],
        ['memberId', params.memberId],
        ['search', params.search],
      ]);
      return request<DatabaseInspectorTableResponse>(
        `/api/owner/data/tables/${encodeURIComponent(table)}${qs ? `?${qs}` : ''}`,
      );
    },
    enabled,
  });
}

export function useUpdateOwnerMember() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateMemberInput }) =>
      request<Member>(`/api/owner/members/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.owner.members });
      void qc.invalidateQueries({ queryKey: queryKeys.me });
    },
  });
}

export function useDeleteOwnerMember() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      request<{ deleted: boolean; id: string }>(`/api/owner/members/${id}`, {
        method: 'DELETE',
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.owner.members });
    },
  });
}

export function useDownloadOwnerBackup() {
  return useMutation({
    mutationFn: () => downloadFile('/api/owner/backup', `budget-${todayIsoDate()}.db`),
  });
}

// --- Settings ---

export function useSettings() {
  return useQuery({
    queryKey: queryKeys.settings,
    queryFn: () => request<Settings>('/api/settings'),
  });
}

export function useUpdateSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateSettingsInput) =>
      request<Settings>('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.settings });
    },
  });
}

// --- Accounts ---

export function useAccounts(includeArchived = false) {
  return useQuery({
    queryKey: queryKeys.accounts.list(includeArchived),
    queryFn: () => request<AccountWithBalance[]>(`/api/accounts?includeArchived=${includeArchived}`),
  });
}

export function useCreateAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateAccountInput) =>
      request<AccountWithBalance>('/api/accounts', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      void invalidateFinancialViews(qc);
    },
  });
}

export function useUpdateAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateAccountInput }) =>
      request<AccountWithBalance>(`/api/accounts/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      void invalidateFinancialViews(qc);
    },
  });
}

export function useDeleteAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      request<{ deleted: boolean; id: string }>(`/api/accounts/${id}`, {
        method: 'DELETE',
      }),
    onSuccess: () => {
      void invalidateFinancialViews(qc);
    },
  });
}

// --- Categories & Category Groups ---

export function useCategories(includeArchived = false) {
  return useQuery({
    queryKey: queryKeys.categories.list(includeArchived),
    queryFn: () =>
      request<CategoryGroupWithCategories[]>(`/api/categories?includeArchived=${includeArchived}`),
  });
}

export function useCreateCategoryGroup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateCategoryGroupInput) =>
      request<CategoryGroupWithCategories>('/api/category-groups', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      void invalidateCategoryViews(qc);
    },
  });
}

export function useUpdateCategoryGroup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateCategoryGroupInput }) =>
      request<CategoryGroupWithCategories>(`/api/category-groups/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      void invalidateCategoryViews(qc);
    },
  });
}

export function useDeleteCategoryGroup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      request<{ deleted: boolean; id: string }>(`/api/category-groups/${id}`, {
        method: 'DELETE',
      }),
    onSuccess: () => {
      void invalidateCategoryViews(qc);
    },
  });
}

export function useCreateCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateCategoryInput) =>
      request<Category>('/api/categories', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      void invalidateCategoryViews(qc);
    },
  });
}

export function useUpdateCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateCategoryInput }) =>
      request<Category>(`/api/categories/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      void invalidateCategoryViews(qc);
    },
  });
}

export function useDeleteCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      request<{ deleted: boolean; id: string }>(`/api/categories/${id}`, {
        method: 'DELETE',
      }),
    onSuccess: () => {
      void invalidateCategoryViews(qc);
    },
  });
}

// --- Budgets & Reports ---

export function useMonthlyBudget(month: string) {
  return useQuery({
    queryKey: queryKeys.budgets.month(month),
    queryFn: () => request<MonthlyBudgetResponse>(`/api/budgets/${month}`),
  });
}

export function useSetMonthlyBudget() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      month,
      categoryId,
      input,
    }: {
      month: string;
      categoryId: string;
      input: SetMonthlyBudgetInput;
    }) =>
      request<MonthlyBudgetResponse>(`/api/budgets/${month}/categories/${categoryId}`, {
        method: 'PUT',
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      void invalidateBudgetViews(qc);
    },
  });
}

export function useClearMonthlyBudgetOverride() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ month, categoryId }: { month: string; categoryId: string }) =>
      request<MonthlyBudgetResponse>(`/api/budgets/${month}/categories/${categoryId}`, {
        method: 'DELETE',
      }),
    onSuccess: () => {
      void invalidateBudgetViews(qc);
    },
  });
}

export function useOverview(month: string) {
  return useQuery({
    queryKey: queryKeys.overview.month(month),
    queryFn: () => request<OverviewResponse>(`/api/reports/overview?month=${encodeURIComponent(month)}`),
  });
}

export function useTrends(months: 6 | 12, endMonth?: string) {
  return useQuery({
    queryKey: queryKeys.trends.range(months, endMonth),
    queryFn: () => {
      const qs = buildQueryString([
        ['months', months],
        ['endMonth', endMonth],
      ]);
      return request<TrendsResponse>(`/api/reports/trends?${qs}`);
    },
  });
}

// --- Transactions ---

function buildTransactionFilterQueryString(
  filters: TransactionFilterFields,
  pagination?: { limit: number; offset: number },
): string {
  return buildQueryString([
    ['month', filters.month],
    ['startDate', filters.startDate],
    ['endDate', filters.endDate],
    ['accountId', filters.accountId],
    ['categoryId', filters.categoryId],
    ['search', filters.search],
    ['uncategorizedOnly', filters.uncategorizedOnly],
    ['transfersOnly', filters.transfersOnly],
    ['limit', pagination?.limit],
    ['offset', pagination?.offset],
  ]);
}

export function useInfiniteTransactions(
  filters: TransactionFilterFields = {},
  pageSize = 50,
) {
  return useInfiniteQuery({
    queryKey: queryKeys.transactions.infinite(filters, pageSize),
    initialPageParam: 0,
    queryFn: ({ pageParam }) => {
      const qs = buildTransactionFilterQueryString(filters, {
        limit: pageSize,
        offset: pageParam,
      });
      return request<ListTransactionsResponse>(
        `/api/transactions${qs ? `?${qs}` : ''}`,
      );
    },
    getNextPageParam: (lastPage, allPages) => {
      const loaded = allPages.reduce((sum, p) => sum + p.transactions.length, 0);
      return loaded < lastPage.total ? loaded : undefined;
    },
  });
}

export function useExportTransactionsCsv() {
  return useMutation({
    mutationFn: async (filters: TransactionFilterFields) => {
      const qs = buildTransactionFilterQueryString(filters);
      const fallbackFilename = buildTransactionsCsvFilename(filters.month);
      const result = await downloadFile(
        `/api/transactions/export${qs ? `?${qs}` : ''}`,
        fallbackFilename,
      );
      const exportedCount = Number.parseInt(result.headers['x-export-count'] ?? '', 10);
      const totalCount = Number.parseInt(result.headers['x-export-total'] ?? '', 10);
      const truncated = result.headers['x-export-truncated'] === 'true';
      return {
        blob: result.blob,
        filename: result.filename,
        exportedCount: Number.isFinite(exportedCount) ? exportedCount : null,
        totalCount: Number.isFinite(totalCount) ? totalCount : null,
        truncated,
      };
    },
  });
}

export function usePayeeSuggestions(
  search: string,
  options?: { enabled?: boolean; limit?: number },
) {
  const trimmed = search.trim();
  const limit = options?.limit ?? 8;
  return useQuery({
    queryKey: queryKeys.transactions.payees(trimmed, limit),
    queryFn: () => {
      const qs = buildQueryString([
        ['search', trimmed || undefined],
        ['limit', limit],
      ]);
      return request<PayeeSuggestion[]>(`/api/transactions/payees${qs ? `?${qs}` : ''}`);
    },
    enabled: options?.enabled ?? true,
    placeholderData: (prev) => prev,
  });
}

export function useCreateTransaction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateTransactionInput) =>
      request<
        | TransactionDetail
        | { transaction: TransactionDetail; peerTransaction: TransactionDetail }
        | { transactions: TransactionDetail[] }
      >('/api/transactions', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      void invalidateFinancialViews(qc);
    },
  });
}

export function useUpdateTransaction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateTransactionInput }) =>
      request<TransactionDetail>(`/api/transactions/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      void invalidateFinancialViews(qc);
    },
  });
}

export function useDeleteTransaction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      request<{ deleted: boolean; id: string; deletedPeerId: string | null }>(
        `/api/transactions/${id}`,
        { method: 'DELETE' },
      ),
    onSuccess: () => {
      void invalidateFinancialViews(qc);
    },
  });
}

export function useBulkTransactions() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: BulkTransactionsInput) =>
      request<BulkTransactionsResult>('/api/transactions/bulk', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      void invalidateFinancialViews(qc);
    },
  });
}

// --- Rules ---

export function useRules() {
  return useQuery({
    queryKey: queryKeys.rules,
    queryFn: () => request<CategorizationRuleDetail[]>('/api/rules'),
  });
}

export function useCreateRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateRuleInput) =>
      request<CategorizationRuleDetail>('/api/rules', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.rules });
    },
  });
}

export function useUpdateRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateRuleInput }) =>
      request<CategorizationRuleDetail>(`/api/rules/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.rules });
    },
  });
}

export function useDeleteRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      request<{ deleted: boolean; id: string }>(`/api/rules/${id}`, {
        method: 'DELETE',
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.rules });
    },
  });
}

export function useApplyRules() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => request<{ updatedCount: number }>('/api/rules/apply', { method: 'POST' }),
    onSuccess: () => {
      void invalidateFinancialViews(qc);
    },
  });
}

// --- Recurring ---

export function useRecurring() {
  return useQuery({
    queryKey: queryKeys.recurring,
    queryFn: () => request<RecurringItemDetail[]>('/api/recurring'),
  });
}

export function useCreateRecurring() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateRecurringInput) =>
      request<RecurringItemDetail>('/api/recurring', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      void invalidateRecurringViews(qc);
    },
  });
}

export function useUpdateRecurring() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateRecurringInput }) =>
      request<RecurringItemDetail>(`/api/recurring/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      void invalidateRecurringViews(qc);
    },
  });
}

export function useDeleteRecurring() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      request<{ deleted: boolean; id: string }>(`/api/recurring/${id}`, {
        method: 'DELETE',
      }),
    onSuccess: () => {
      void invalidateRecurringViews(qc);
    },
  });
}

export function useLogRecurring() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input = {} }: { id: string; input?: LogRecurringInput }) =>
      request<{ transaction: TransactionDetail; recurringItem: RecurringItemDetail }>(
        `/api/recurring/${id}/log`,
        { method: 'POST', body: JSON.stringify(input) },
      ),
    onSuccess: () => {
      void invalidateFinancialViews(qc);
    },
  });
}

// --- Imports ---

export function useImportProfiles() {
  return useQuery({
    queryKey: queryKeys.importProfiles,
    queryFn: () => request<ImportProfileDetail[]>('/api/import-profiles'),
  });
}

export function useCreateImportProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateImportProfileInput) =>
      request<ImportProfileDetail>('/api/import-profiles', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.importProfiles });
    },
  });
}

export function useDeleteImportProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      request<{ deleted: boolean; id: string }>(`/api/import-profiles/${id}`, {
        method: 'DELETE',
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.importProfiles });
    },
  });
}

export function usePreviewImport() {
  return useMutation({
    mutationFn: (input: ImportPreviewRequest) =>
      request<ImportPreviewResponse>('/api/imports/preview', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
  });
}

export function useCommitImport() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ImportCommitRequest) =>
      request<{ importedCount: number }>('/api/imports/commit', {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    onSuccess: () => {
      void invalidateFinancialViews(qc);
    },
  });
}
