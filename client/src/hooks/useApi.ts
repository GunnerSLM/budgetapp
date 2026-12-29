import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CreateAccountInput,
  CreateCategoryGroupInput,
  CreateCategoryInput,
  CreateImportProfileInput,
  CreateRecurringInput,
  CreateRuleInput,
  CreateTransactionInput,
  DatabaseInspectorTableName,
  ImportCommitRequest,
  ImportPreviewRequest,
  LogRecurringInput,
  SetMonthlyBudgetInput,
  UpdateAccountInput,
  UpdateCategoryGroupInput,
  UpdateCategoryInput,
  UpdateMemberInput,
  UpdateRecurringInput,
  UpdateRuleInput,
  UpdateSettingsInput,
  UpdateTransactionInput,
} from '@budgetapp/shared';
import { api, type DatabaseInspectorTableParams, type TransactionFilters } from '../lib/api';

function invalidateFinancialViews(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: ['transactions'] });
  qc.invalidateQueries({ queryKey: ['accounts'] });
  qc.invalidateQueries({ queryKey: ['budget'] });
  qc.invalidateQueries({ queryKey: ['overview'] });
  qc.invalidateQueries({ queryKey: ['trends'] });
  qc.invalidateQueries({ queryKey: ['recurring'] });
}

export function useMe() {
  return useQuery({ queryKey: ['me'], queryFn: api.getMe });
}

export function useAdminMembers(enabled = true) {
  return useQuery({
    queryKey: ['admin-members'],
    queryFn: api.getAdminMembers,
    enabled,
  });
}

export function useAdminDatabaseOverview(enabled = true) {
  return useQuery({
    queryKey: ['admin-database-overview'],
    queryFn: api.getAdminDatabaseOverview,
    enabled,
  });
}

export function useAdminDatabaseTable(
  table: DatabaseInspectorTableName,
  params: DatabaseInspectorTableParams,
  enabled = true,
) {
  return useQuery({
    queryKey: ['admin-database-table', table, params],
    queryFn: () => api.getAdminDatabaseTable(table, params),
    enabled,
  });
}

export function useUpdateAdminMember() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateMemberInput }) =>
      api.updateAdminMember(id, input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin-members'] });
      qc.invalidateQueries({ queryKey: ['me'] });
    },
  });
}

export function useDeleteAdminMember() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.deleteAdminMember(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin-members'] });
    },
  });
}

export function useSettings() {
  return useQuery({ queryKey: ['settings'], queryFn: api.getSettings });
}

export function useUpdateSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateSettingsInput) => api.updateSettings(input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['settings'] }),
  });
}

export function useAccounts(includeArchived = false) {
  return useQuery({
    queryKey: ['accounts', { includeArchived }],
    queryFn: () => api.getAccounts(includeArchived),
  });
}

export function useCreateAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateAccountInput) => api.createAccount(input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['accounts'] });
      qc.invalidateQueries({ queryKey: ['overview'] });
    },
  });
}

export function useUpdateAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateAccountInput }) =>
      api.updateAccount(id, input),
    onSuccess: () => invalidateFinancialViews(qc),
  });
}

export function useDeleteAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.deleteAccount(id),
    onSuccess: () => invalidateFinancialViews(qc),
  });
}

export function useCategories(includeArchived = false) {
  return useQuery({
    queryKey: ['categories', { includeArchived }],
    queryFn: () => api.getCategories(includeArchived),
  });
}

export function useCreateCategoryGroup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateCategoryGroupInput) => api.createCategoryGroup(input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['categories'] });
      qc.invalidateQueries({ queryKey: ['budget'] });
      qc.invalidateQueries({ queryKey: ['overview'] });
    },
  });
}

export function useUpdateCategoryGroup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateCategoryGroupInput }) =>
      api.updateCategoryGroup(id, input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['categories'] });
      qc.invalidateQueries({ queryKey: ['budget'] });
      qc.invalidateQueries({ queryKey: ['overview'] });
    },
  });
}

export function useDeleteCategoryGroup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.deleteCategoryGroup(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['categories'] });
      invalidateFinancialViews(qc);
    },
  });
}

export function useCreateCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateCategoryInput) => api.createCategory(input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['categories'] });
      qc.invalidateQueries({ queryKey: ['budget'] });
      qc.invalidateQueries({ queryKey: ['overview'] });
    },
  });
}

export function useUpdateCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateCategoryInput }) =>
      api.updateCategory(id, input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['categories'] });
      invalidateFinancialViews(qc);
    },
  });
}

export function useDeleteCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.deleteCategory(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['categories'] });
      invalidateFinancialViews(qc);
    },
  });
}

export function useMonthlyBudget(month: string) {
  return useQuery({
    queryKey: ['budget', month],
    queryFn: () => api.getMonthlyBudget(month),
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
    }) => api.setMonthlyBudget(month, categoryId, input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['budget'] });
      qc.invalidateQueries({ queryKey: ['categories'] });
      qc.invalidateQueries({ queryKey: ['overview'] });
    },
  });
}

export function useClearMonthlyBudgetOverride() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ month, categoryId }: { month: string; categoryId: string }) =>
      api.clearMonthlyBudgetOverride(month, categoryId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['budget'] });
      qc.invalidateQueries({ queryKey: ['overview'] });
    },
  });
}

export function useOverview(month: string) {
  return useQuery({
    queryKey: ['overview', month],
    queryFn: () => api.getOverview(month),
  });
}

export function useTrends(months: 6 | 12, endMonth?: string) {
  return useQuery({
    queryKey: ['trends', months, endMonth ?? 'current'],
    queryFn: () => api.getTrends(months, endMonth),
  });
}

export function useInfiniteTransactions(
  filters: Omit<TransactionFilters, 'limit' | 'offset'> = {},
  pageSize = 50,
) {
  return useInfiniteQuery({
    queryKey: ['transactions', 'infinite', filters, pageSize],
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      api.getTransactions({ ...filters, limit: pageSize, offset: pageParam }),
    getNextPageParam: (lastPage, allPages) => {
      const loaded = allPages.reduce((sum, p) => sum + p.transactions.length, 0);
      return loaded < lastPage.total ? loaded : undefined;
    },
  });
}

export function useCreateTransaction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateTransactionInput) => api.createTransaction(input),
    onSuccess: () => invalidateFinancialViews(qc),
  });
}

export function useUpdateTransaction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateTransactionInput }) =>
      api.updateTransaction(id, input),
    onSuccess: () => invalidateFinancialViews(qc),
  });
}

export function useDeleteTransaction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.deleteTransaction(id),
    onSuccess: () => invalidateFinancialViews(qc),
  });
}

// --- Rules ---
export function useRules() {
  return useQuery({ queryKey: ['rules'], queryFn: api.getRules });
}

export function useCreateRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateRuleInput) => api.createRule(input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['rules'] }),
  });
}

export function useUpdateRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateRuleInput }) =>
      api.updateRule(id, input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['rules'] }),
  });
}

export function useDeleteRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.deleteRule(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['rules'] }),
  });
}

export function useApplyRules() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.applyRules(),
    onSuccess: () => invalidateFinancialViews(qc),
  });
}

// --- Recurring ---
export function useRecurring() {
  return useQuery({ queryKey: ['recurring'], queryFn: api.getRecurring });
}

export function useCreateRecurring() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateRecurringInput) => api.createRecurring(input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['recurring'] });
      qc.invalidateQueries({ queryKey: ['overview'] });
    },
  });
}

export function useUpdateRecurring() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateRecurringInput }) =>
      api.updateRecurring(id, input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['recurring'] });
      qc.invalidateQueries({ queryKey: ['overview'] });
    },
  });
}

export function useDeleteRecurring() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.deleteRecurring(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['recurring'] });
      qc.invalidateQueries({ queryKey: ['overview'] });
    },
  });
}

export function useLogRecurring() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input?: LogRecurringInput }) =>
      api.logRecurring(id, input),
    onSuccess: () => invalidateFinancialViews(qc),
  });
}

// --- Imports ---
export function useImportProfiles() {
  return useQuery({ queryKey: ['import-profiles'], queryFn: api.getImportProfiles });
}

export function useCreateImportProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateImportProfileInput) => api.createImportProfile(input),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['import-profiles'] }),
  });
}

export function useDeleteImportProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.deleteImportProfile(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['import-profiles'] }),
  });
}

export function usePreviewImport() {
  return useMutation({
    mutationFn: (input: ImportPreviewRequest) => api.previewImport(input),
  });
}

export function useCommitImport() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ImportCommitRequest) => api.commitImport(input),
    onSuccess: () => invalidateFinancialViews(qc),
  });
}
