import {
  todayIsoDate,
  type AccountWithBalance,
  CategorizationRuleDetail,
  Category,
  CategoryGroupWithCategories,
  CreateAccountInput,
  CreateCategoryGroupInput,
  CreateCategoryInput,
  CreateImportProfileInput,
  CreateRecurringInput,
  CreateRuleInput,
  CreateTransactionInput,
  DatabaseInspectorOverview,
  DatabaseInspectorTableName,
  DatabaseInspectorTableQuery,
  DatabaseInspectorTableResponse,
  ImportCommitRequest,
  ImportPreviewRequest,
  ImportPreviewResponse,
  ImportProfileDetail,
  LogRecurringInput,
  Member,
  MonthlyBudgetResponse,
  OverviewResponse,
  RecurringItemDetail,
  SetMonthlyBudgetInput,
  Settings,
  TransactionDetail,
  TrendsResponse,
  UpdateAccountInput,
  UpdateCategoryGroupInput,
  UpdateCategoryInput,
  UpdateMemberInput,
  UpdateRecurringInput,
  UpdateRuleInput,
  UpdateSettingsInput,
  UpdateTransactionInput,
} from '@budgetapp/shared';

export class ApiError extends Error {
  readonly status: number;
  readonly publicUrl: string | null;

  constructor(message: string, status: number, publicUrl?: string | null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.publicUrl = publicUrl ?? null;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

export function isUnauthorizedError(error: unknown): error is ApiError {
  return isApiError(error) && error.status === 401;
}

async function parseApiError(res: Response): Promise<ApiError> {
  let message = `Request failed (${res.status})`;
  let publicUrl: string | null = null;
  try {
    const data = await res.json();
    if (typeof data?.error === 'string') {
      message = data.error;
    } else if (data?.error?.formErrors?.length) {
      message = data.error.formErrors.join(', ');
    } else if (data?.error?.fieldErrors) {
      const first = Object.values(data.error.fieldErrors).flat()[0];
      if (typeof first === 'string') message = first;
    }
    if (typeof data?.publicUrl === 'string' && data.publicUrl.trim()) {
      publicUrl = data.publicUrl.trim();
    }
  } catch {
    // ignore json parse errors
  }
  return new ApiError(message, res.status, publicUrl);
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  if (!res.ok) {
    throw await parseApiError(res);
  }

  return res.json() as Promise<T>;
}

export interface TransactionFilters {
  month?: string;
  startDate?: string;
  endDate?: string;
  accountId?: string;
  categoryId?: string;
  search?: string;
  uncategorizedOnly?: boolean;
  transfersOnly?: boolean;
  limit?: number;
  offset?: number;
}

export const api = {
  getMe: () => request<Member>('/api/me'),
  getOwnerMembers: () => request<Member[]>('/api/owner/members'),
  updateOwnerMember: (id: string, input: UpdateMemberInput) =>
    request<Member>(`/api/owner/members/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),
  deleteOwnerMember: (id: string) =>
    request<{ deleted: boolean; id: string }>(`/api/owner/members/${id}`, { method: 'DELETE' }),
  downloadOwnerBackup: async (): Promise<{ blob: Blob; filename: string }> => {
    const res = await fetch('/api/owner/backup');
    if (!res.ok) {
      throw await parseApiError(res);
    }
    const disposition = res.headers.get('Content-Disposition') ?? '';
    const match = disposition.match(/filename="?([^";]+)"?/i);
    const filename = match?.[1] || `budget-${todayIsoDate()}.db`;
    const blob = await res.blob();
    return { blob, filename };
  },
  getOwnerDatabaseOverview: () => request<DatabaseInspectorOverview>('/api/owner/data/overview'),
  getOwnerDatabaseTable: (
    table: DatabaseInspectorTableName,
    filters: DatabaseInspectorTableQuery = {},
  ) => {
    const params = new URLSearchParams();
    if (filters.limit !== undefined) params.set('limit', String(filters.limit));
    if (filters.offset !== undefined) params.set('offset', String(filters.offset));
    if (filters.sortBy) params.set('sortBy', filters.sortBy);
    if (filters.sortDir) params.set('sortDir', filters.sortDir);
    if (filters.memberId) params.set('memberId', filters.memberId);
    if (filters.search) params.set('search', filters.search);
    const qs = params.toString();
    return request<DatabaseInspectorTableResponse>(
      `/api/owner/data/tables/${encodeURIComponent(table)}${qs ? `?${qs}` : ''}`,
    );
  },

  getSettings: () => request<Settings>('/api/settings'),
  updateSettings: (input: UpdateSettingsInput) =>
    request<Settings>('/api/settings', { method: 'PATCH', body: JSON.stringify(input) }),

  getAccounts: (includeArchived = false) =>
    request<AccountWithBalance[]>(`/api/accounts?includeArchived=${includeArchived}`),
  createAccount: (input: CreateAccountInput) =>
    request<AccountWithBalance>('/api/accounts', { method: 'POST', body: JSON.stringify(input) }),
  updateAccount: (id: string, input: UpdateAccountInput) =>
    request<AccountWithBalance>(`/api/accounts/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),
  deleteAccount: (id: string) =>
    request<{ deleted: boolean; id: string }>(`/api/accounts/${id}`, { method: 'DELETE' }),

  getCategories: (includeArchived = false) =>
    request<CategoryGroupWithCategories[]>(`/api/categories?includeArchived=${includeArchived}`),
  createCategoryGroup: (input: CreateCategoryGroupInput) =>
    request<CategoryGroupWithCategories>('/api/category-groups', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateCategoryGroup: (id: string, input: UpdateCategoryGroupInput) =>
    request<CategoryGroupWithCategories>(`/api/category-groups/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),
  deleteCategoryGroup: (id: string) =>
    request<{ deleted: boolean; id: string }>(`/api/category-groups/${id}`, { method: 'DELETE' }),
  createCategory: (input: CreateCategoryInput) =>
    request<Category>('/api/categories', { method: 'POST', body: JSON.stringify(input) }),
  updateCategory: (id: string, input: UpdateCategoryInput) =>
    request<Category>(`/api/categories/${id}`, { method: 'PATCH', body: JSON.stringify(input) }),
  deleteCategory: (id: string) =>
    request<{ deleted: boolean; id: string }>(`/api/categories/${id}`, { method: 'DELETE' }),

  getMonthlyBudget: (month: string) => request<MonthlyBudgetResponse>(`/api/budgets/${month}`),
  setMonthlyBudget: (month: string, categoryId: string, input: SetMonthlyBudgetInput) =>
    request<MonthlyBudgetResponse>(`/api/budgets/${month}/categories/${categoryId}`, {
      method: 'PUT',
      body: JSON.stringify(input),
    }),
  clearMonthlyBudgetOverride: (month: string, categoryId: string) =>
    request<MonthlyBudgetResponse>(`/api/budgets/${month}/categories/${categoryId}`, {
      method: 'DELETE',
    }),

  getOverview: (month: string) =>
    request<OverviewResponse>(`/api/reports/overview?month=${encodeURIComponent(month)}`),

  getTrends: (months: 6 | 12, endMonth?: string) => {
    const params = new URLSearchParams({ months: String(months) });
    if (endMonth) params.set('endMonth', endMonth);
    return request<TrendsResponse>(`/api/reports/trends?${params.toString()}`);
  },

  getTransactions: (filters: TransactionFilters = {}) => {
    const params = new URLSearchParams();
    if (filters.month) params.set('month', filters.month);
    if (filters.startDate) params.set('startDate', filters.startDate);
    if (filters.endDate) params.set('endDate', filters.endDate);
    if (filters.accountId) params.set('accountId', filters.accountId);
    if (filters.categoryId) params.set('categoryId', filters.categoryId);
    if (filters.search) params.set('search', filters.search);
    if (filters.uncategorizedOnly) params.set('uncategorizedOnly', 'true');
    if (filters.transfersOnly) params.set('transfersOnly', 'true');
    if (filters.limit !== undefined) params.set('limit', String(filters.limit));
    if (filters.offset !== undefined) params.set('offset', String(filters.offset));
    const qs = params.toString();
    return request<{ transactions: TransactionDetail[]; total: number }>(
      `/api/transactions${qs ? `?${qs}` : ''}`,
    );
  },

  createTransaction: (input: CreateTransactionInput) =>
    request<
      | TransactionDetail
      | { transaction: TransactionDetail; peerTransaction: TransactionDetail }
      | { transactions: TransactionDetail[] }
    >('/api/transactions', { method: 'POST', body: JSON.stringify(input) }),

  updateTransaction: (id: string, input: UpdateTransactionInput) =>
    request<TransactionDetail>(`/api/transactions/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),

  deleteTransaction: (id: string) =>
    request<{ deleted: boolean; id: string; deletedPeerId: string | null }>(
      `/api/transactions/${id}`,
      { method: 'DELETE' },
    ),

  // Rules
  getRules: () => request<CategorizationRuleDetail[]>('/api/rules'),
  createRule: (input: CreateRuleInput) =>
    request<CategorizationRuleDetail>('/api/rules', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateRule: (id: string, input: UpdateRuleInput) =>
    request<CategorizationRuleDetail>(`/api/rules/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),
  deleteRule: (id: string) =>
    request<{ deleted: boolean; id: string }>(`/api/rules/${id}`, { method: 'DELETE' }),
  applyRules: () => request<{ updatedCount: number }>('/api/rules/apply', { method: 'POST' }),

  // Recurring
  getRecurring: () => request<RecurringItemDetail[]>('/api/recurring'),
  createRecurring: (input: CreateRecurringInput) =>
    request<RecurringItemDetail>('/api/recurring', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateRecurring: (id: string, input: UpdateRecurringInput) =>
    request<RecurringItemDetail>(`/api/recurring/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),
  deleteRecurring: (id: string) =>
    request<{ deleted: boolean; id: string }>(`/api/recurring/${id}`, { method: 'DELETE' }),
  logRecurring: (id: string, input: LogRecurringInput = {}) =>
    request<{ transaction: TransactionDetail; recurringItem: RecurringItemDetail }>(
      `/api/recurring/${id}/log`,
      { method: 'POST', body: JSON.stringify(input) },
    ),

  // Imports & Profiles
  getImportProfiles: () => request<ImportProfileDetail[]>('/api/import-profiles'),
  createImportProfile: (input: CreateImportProfileInput) =>
    request<ImportProfileDetail>('/api/import-profiles', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  deleteImportProfile: (id: string) =>
    request<{ deleted: boolean; id: string }>(`/api/import-profiles/${id}`, { method: 'DELETE' }),
  previewImport: (input: ImportPreviewRequest) =>
    request<ImportPreviewResponse>('/api/imports/preview', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  commitImport: (input: ImportCommitRequest) =>
    request<{ importedCount: number }>('/api/imports/commit', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
};
