import React, { useCallback, useMemo, useState } from 'react';
import { ArrowLeftRight, Split } from 'lucide-react';
import {
  parseCurrencyToCents,
  type AccountWithBalance,
  type CategoryGroupWithCategories,
  type PayeeSuggestion,
} from '@budgetapp/shared';
import { useEscapeLayer } from '../hooks/usePopoverDismiss';
import {
  changeTransferFromAccount,
  filterCategoryGroupsForMode,
  switchAccountSplitMode,
  switchTransactionFormMode,
  toggleAccountSplit,
  toggleCategorySplit,
  type TransactionFormMode,
  type TransactionFormState,
} from '../lib/transactionForm';
import { Input, Label, Select } from './ui';
import { AccountSplitEditor } from './AccountSplitEditor';
import { CategoryModal } from './CategoryModal';
import { CategorySelect } from './CategorySelect';
import { SplitEditor } from './SplitEditor';

const CREATE_PAYEE_PLACEHOLDERS: Record<TransactionFormMode, string> = {
  transfer: 'e.g., Credit card payoff',
  income: 'e.g., Acme Corp Payroll',
  expense: 'e.g., Trader Joes',
};

const VARIANT_CONFIG = {
  create: {
    availableModes: ['expense', 'income', 'transfer'] as TransactionFormMode[],
    modeGroupLabel: 'Transaction type',
    amountTextClass: 'text-base',
    accountRequired: true,
    notesLabel: 'Notes (optional)',
    notesPlaceholder: 'Add a quick note...',
  },
  edit: {
    availableModes: ['expense', 'income'] as TransactionFormMode[],
    modeGroupLabel: 'Transaction kind',
    amountTextClass: '',
    accountRequired: false,
    notesLabel: 'Notes',
    notesPlaceholder: 'Optional notes...',
  },
} as const;

export interface TransactionFormProps {
  variant: 'create' | 'edit';
  idPrefix: string;
  state: TransactionFormState;
  onChange: React.Dispatch<React.SetStateAction<TransactionFormState>>;
  accounts: AccountWithBalance[];
  categoryGroups: CategoryGroupWithCategories[];
  currency: string;
  locale: string;
  error: string | null;
  onSubmit: (e: React.FormEvent) => void;
  footer: React.ReactNode;
  extraContent?: React.ReactNode;
  autoFocusAmount?: boolean;
  amountColWidth?: string;
  formRef?: React.RefObject<HTMLFormElement | null>;
  amountInputRef?: React.RefObject<HTMLInputElement | null>;
  payeeSuggestions?: PayeeSuggestion[];
  onSelectPayeeSuggestion?: (suggestion: PayeeSuggestion) => void;
  onCategoryTouched?: () => void;
}

export function TransactionForm({
  variant,
  idPrefix,
  state,
  onChange,
  accounts,
  categoryGroups,
  currency,
  locale,
  error,
  onSubmit,
  footer,
  extraContent,
  autoFocusAmount = false,
  amountColWidth = '100px',
  formRef,
  amountInputRef,
  payeeSuggestions,
  onSelectPayeeSuggestion,
  onCategoryTouched,
}: TransactionFormProps) {
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [payeeDropdownOpen, setPayeeDropdownOpen] = useState(false);
  const [activeSuggestionIdx, setActiveSuggestionIdx] = useState(-1);

  const { groupsForMode, relevantGroups } = useMemo(
    () => filterCategoryGroupsForMode(categoryGroups, state.mode),
    [categoryGroups, state.mode],
  );

  const relevantCategoryIds = useMemo(() => {
    const ids = new Set<string>();
    for (const g of relevantGroups) {
      for (const c of g.categories) {
        ids.add(c.id);
      }
    }
    return ids;
  }, [relevantGroups]);

  const totalAbsCents = useMemo(() => {
    const parsed = parseCurrencyToCents(state.amount);
    return parsed !== null && parsed > 0 ? parsed : 0;
  }, [state.amount]);

  const isTransfer = state.mode === 'transfer';
  const isTransferEdit = variant === 'edit' && isTransfer;
  const isTransferCreate = variant === 'create' && isTransfer;
  const canAccountSplit = variant === 'create' && !isTransfer && accounts.length >= 2;
  const isAccountSplitActive = canAccountSplit && state.isAccountSplit;
  const config = VARIANT_CONFIG[variant];
  const hasPayeeAutocomplete = payeeSuggestions !== undefined && !isTransfer;
  const suggestions = hasPayeeAutocomplete ? payeeSuggestions : [];
  const showPayeeListbox = hasPayeeAutocomplete && payeeDropdownOpen && suggestions.length > 0;
  const payeeListboxId = `${idPrefix}-payee-listbox`;
  const clampedActiveIdx =
    activeSuggestionIdx >= 0 && activeSuggestionIdx < suggestions.length
      ? activeSuggestionIdx
      : -1;

  const setField = <K extends keyof TransactionFormState>(
    key: K,
    value: TransactionFormState[K],
  ) => {
    onChange((prev) => ({ ...prev, [key]: value }));
  };

  const closePayeeListbox = useCallback(() => {
    setPayeeDropdownOpen(false);
    setActiveSuggestionIdx(-1);
  }, []);

  useEscapeLayer(showPayeeListbox, closePayeeListbox);

  const handleSelectSuggestion = (suggestion: PayeeSuggestion) => {
    onSelectPayeeSuggestion?.(suggestion);
    closePayeeListbox();
  };

  const handlePayeeKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!showPayeeListbox) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveSuggestionIdx((prev) => (prev + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveSuggestionIdx((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
    } else if (e.key === 'Enter' && clampedActiveIdx >= 0) {
      e.preventDefault();
      handleSelectSuggestion(suggestions[clampedActiveIdx]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closePayeeListbox();
    }
  };

  return (
    <>
      <form ref={formRef} onSubmit={onSubmit} className="space-y-4">
        {isTransferEdit && (
          <div className="flex items-center gap-2 rounded-xl bg-surface-subtle px-3.5 py-2.5 text-xs text-ink-muted">
            <ArrowLeftRight className="h-4 w-4 shrink-0 text-sage" />
            <span>
              Editing the date, amount, or notes updates both sides of this transfer. Transfers are
              excluded from budget spending.
            </span>
          </div>
        )}

        {!isTransferEdit && (
          <div
            className={`grid rounded-xl bg-surface-subtle p-1 ${
              config.availableModes.length === 3 ? 'grid-cols-3' : 'grid-cols-2'
            }`}
            role="group"
            aria-label={config.modeGroupLabel}
          >
            {config.availableModes.map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={state.mode === m}
                onClick={() => onChange((prev) => switchTransactionFormMode(prev, m, accounts))}
                className={`rounded-lg py-1.5 text-xs font-semibold capitalize transition-colors cursor-pointer ${
                  state.mode === m
                    ? 'bg-surface text-ink shadow-xs'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                {m}
              </button>
            ))}
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor={`${idPrefix}-amount`}>Amount</Label>
            <Input
              ref={amountInputRef}
              id={`${idPrefix}-amount`}
              inputMode="decimal"
              value={state.amount}
              onChange={(e) => setField('amount', e.target.value)}
              placeholder="0.00"
              className={`tabular-nums font-medium ${config.amountTextClass}`}
              required
              autoFocus={autoFocusAmount}
            />
          </div>
          <div>
            <Label htmlFor={`${idPrefix}-date`}>Date</Label>
            <Input
              id={`${idPrefix}-date`}
              type="date"
              value={state.date}
              onChange={(e) => setField('date', e.target.value)}
              required
            />
          </div>
        </div>

        {isTransferCreate ? (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor={`${idPrefix}-from`}>From Account</Label>
              <Select
                id={`${idPrefix}-from`}
                value={state.accountId}
                onChange={(e) =>
                  onChange((prev) => changeTransferFromAccount(prev, e.target.value, accounts))
                }
                required
              >
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor={`${idPrefix}-to`}>To Account</Label>
              <Select
                id={`${idPrefix}-to`}
                value={state.toAccountId}
                onChange={(e) => setField('toAccountId', e.target.value)}
                required
              >
                <option value="">Select destination...</option>
                {accounts
                  .filter((a) => a.id !== state.accountId)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
              </Select>
            </div>
          </div>
        ) : !isTransfer ? (
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <Label
                htmlFor={isAccountSplitActive ? undefined : `${idPrefix}-account`}
                className="mb-0"
              >
                Account
              </Label>
              {canAccountSplit && (
                <button
                  type="button"
                  onClick={() => onChange((prev) => toggleAccountSplit(prev, accounts))}
                  className="inline-flex items-center gap-1 text-xs font-medium text-sage hover:underline cursor-pointer"
                >
                  <Split className="h-3.5 w-3.5" />
                  {isAccountSplitActive ? 'Use single account' : 'Account Split'}
                </button>
              )}
            </div>
            {isAccountSplitActive ? (
              <AccountSplitEditor
                rows={state.accountSplits}
                onChange={(nextRows) => setField('accountSplits', nextRows)}
                mode={state.accountSplitMode}
                onModeChange={(nextMode) =>
                  onChange((prev) => switchAccountSplitMode(prev, nextMode))
                }
                accounts={accounts}
                totalAbsCents={totalAbsCents}
                currency={currency}
                locale={locale}
                amountColWidth={amountColWidth}
              />
            ) : (
              <Select
                id={`${idPrefix}-account`}
                value={state.accountId}
                onChange={(e) => setField('accountId', e.target.value)}
                required={config.accountRequired}
              >
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </Select>
            )}
          </div>
        ) : null}

        <div className="relative">
          <Label htmlFor={`${idPrefix}-payee`}>
            {isTransferCreate ? 'Description (optional)' : 'Payee'}
          </Label>
          <Input
            id={`${idPrefix}-payee`}
            value={state.payee}
            onChange={(e) => {
              setField('payee', e.target.value);
              if (hasPayeeAutocomplete) {
                setPayeeDropdownOpen(true);
                setActiveSuggestionIdx(-1);
              }
            }}
            onFocus={() => {
              if (hasPayeeAutocomplete) {
                setPayeeDropdownOpen(true);
              }
            }}
            onBlur={() => {
              setPayeeDropdownOpen(false);
              setActiveSuggestionIdx(-1);
            }}
            onKeyDown={handlePayeeKeyDown}
            placeholder={variant === 'create' ? CREATE_PAYEE_PLACEHOLDERS[state.mode] : undefined}
            required={!isTransferCreate}
            {...(hasPayeeAutocomplete
              ? {
                  role: 'combobox',
                  'aria-autocomplete': 'list' as const,
                  'aria-expanded': showPayeeListbox,
                  'aria-controls': payeeListboxId,
                  'aria-activedescendant':
                    clampedActiveIdx >= 0 ? `${payeeListboxId}-opt-${clampedActiveIdx}` : undefined,
                  autoComplete: 'off',
                }
              : {})}
          />
          {showPayeeListbox && (
            <ul
              id={payeeListboxId}
              role="listbox"
              aria-label="Recent payees"
              className="absolute z-20 mt-1 max-h-52 w-full overflow-y-auto rounded-xl border border-border-soft bg-surface p-1 shadow-lg"
            >
              {suggestions.map((suggestion, idx) => {
                const isActive = idx === clampedActiveIdx;
                const showCategoryHint =
                  suggestion.categoryName &&
                  suggestion.categoryId &&
                  relevantCategoryIds.has(suggestion.categoryId);
                return (
                  <li
                    key={`${suggestion.payee}-${idx}`}
                    id={`${payeeListboxId}-opt-${idx}`}
                    role="option"
                    aria-selected={isActive}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      handleSelectSuggestion(suggestion);
                    }}
                    onMouseEnter={() => setActiveSuggestionIdx(idx)}
                    className={`flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-sm cursor-pointer transition-colors ${
                      isActive
                        ? 'bg-surface-subtle text-ink'
                        : 'text-ink hover:bg-surface-subtle'
                    }`}
                  >
                    <span className="truncate font-medium">{suggestion.payee}</span>
                    {showCategoryHint && (
                      <span className="shrink-0 rounded-md bg-surface-subtle px-1.5 py-0.5 text-[11px] text-ink-muted">
                        {suggestion.categoryName}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {!isTransfer && (
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <Label htmlFor={state.isSplit ? undefined : `${idPrefix}-category`} className="mb-0">
                Category
              </Label>
              <button
                type="button"
                onClick={() => onChange((prev) => toggleCategorySplit(prev))}
                className="inline-flex items-center gap-1 text-xs font-medium text-sage hover:underline cursor-pointer"
              >
                <Split className="h-3.5 w-3.5" />
                {state.isSplit ? 'Use single category' : 'Category Split'}
              </button>
            </div>

            {!state.isSplit ? (
              <>
                <CategorySelect
                  id={`${idPrefix}-category`}
                  groups={relevantGroups}
                  value={state.categoryId}
                  onChange={(e) => {
                    onCategoryTouched?.();
                    setField('categoryId', e.target.value);
                  }}
                />
                {relevantGroups.length === 0 && (
                  <div className="mt-1.5 flex items-center justify-between gap-2 rounded-lg bg-surface-subtle px-2.5 py-2 text-xs text-ink-muted">
                    <span>
                      No {state.mode} categories yet.{' '}
                      {groupsForMode.length > 0
                        ? `Add one to "${groupsForMode[0].name}" to categorize this transaction.`
                        : 'Create a group and category on the Budget page.'}
                    </span>
                    {groupsForMode.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setCatModalOpen(true)}
                        className="shrink-0 font-medium text-sage hover:underline cursor-pointer"
                      >
                        + Add category
                      </button>
                    )}
                  </div>
                )}
              </>
            ) : (
              <SplitEditor
                splits={state.splits}
                onChange={(nextSplits) => setField('splits', nextSplits)}
                groups={relevantGroups}
                totalAbsCents={totalAbsCents}
                currency={currency}
                locale={locale}
                amountColWidth={amountColWidth}
              />
            )}
          </div>
        )}

        <div>
          <Label htmlFor={`${idPrefix}-notes`}>{config.notesLabel}</Label>
          <Input
            id={`${idPrefix}-notes`}
            value={state.notes}
            onChange={(e) => setField('notes', e.target.value)}
            placeholder={config.notesPlaceholder}
          />
        </div>

        {extraContent}

        {error && (
          <div className="rounded-xl bg-terracotta-soft px-3.5 py-2.5 text-xs text-terracotta">
            {error}
          </div>
        )}

        {footer}
      </form>

      <CategoryModal
        open={catModalOpen}
        onClose={() => setCatModalOpen(false)}
        groups={groupsForMode}
        defaultGroupId={groupsForMode[0]?.id}
        onCreated={(created) => {
          onCategoryTouched?.();
          onChange((prev) => (prev.isSplit ? prev : { ...prev, categoryId: created.id }));
        }}
      />
    </>
  );
}
