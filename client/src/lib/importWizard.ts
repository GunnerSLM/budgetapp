import type {
  CreateImportProfileInput,
  CsvColumnMapping,
  ImportCommitRequest,
  ImportPreviewRequest,
  ImportPreviewResponse,
  ImportPreviewRow,
  ImportProfileDetail,
} from '@budgetapp/shared';

type ImportWizardStep = 'upload' | 'mapping' | 'preview';

export type AmountMode = 'single' | 'split';

interface EditableImportRow extends ImportPreviewRow {
  selected: boolean;
}

interface ImportWizardState {
  step: ImportWizardStep;
  accountId: string;
  fileName: string;
  content: string;
  preview: ImportPreviewResponse | null;
  rows: EditableImportRow[];
  selectedProfileId: string;
  amountMode: AmountMode;
  mapping: CsvColumnMapping;
  saveProfileName: string;
  error: string | null;
}

type ImportWizardAction =
  | { type: 'reset'; accounts: ReadonlyArray<{ id: string }> }
  | { type: 'backfill_account'; accounts: ReadonlyArray<{ id: string }> }
  | { type: 'set_account'; accountId: string }
  | { type: 'set_file'; fileName: string; content: string }
  | { type: 'set_error'; error: string | null }
  | { type: 'apply_analyze_preview'; response: ImportPreviewResponse }
  | { type: 'apply_profile'; profileId: string; profiles: ReadonlyArray<ImportProfileDetail> }
  | { type: 'update_mapping'; patch: Partial<CsvColumnMapping> }
  | { type: 'set_amount_mode'; amountMode: AmountMode }
  | { type: 'set_save_profile_name'; name: string }
  | {
      type: 'apply_mapping_preview';
      response: ImportPreviewResponse;
      clearSaveProfileName?: boolean;
    }
  | { type: 'toggle_row_selected'; rowKey: string; selected: boolean }
  | { type: 'select_non_duplicates' }
  | { type: 'deselect_all' }
  | {
      type: 'edit_row';
      rowKey: string;
      patch: Partial<Pick<EditableImportRow, 'categoryId' | 'payee' | 'notes'>>;
    }
  | { type: 'go_back' };

type ImportWizardResult<T> = { ok: true; payload: T } | { ok: false; error: string };

const DEFAULT_MAPPING: CsvColumnMapping = {
  dateColumn: '',
  dateFormat: 'auto',
  payeeColumn: '',
  amountColumn: '',
  inflowColumn: null,
  outflowColumn: null,
  invertSign: false,
  skipRows: 0,
};

function toEditableRows(rows: ReadonlyArray<ImportPreviewRow>): EditableImportRow[] {
  return rows.map((row) => ({ ...row, selected: !row.isDuplicate }));
}

export function createInitialImportWizardState(
  accounts: ReadonlyArray<{ id: string }>,
): ImportWizardState {
  return {
    step: 'upload',
    accountId: accounts[0]?.id ?? '',
    fileName: '',
    content: '',
    preview: null,
    rows: [],
    selectedProfileId: '',
    amountMode: 'single',
    mapping: { ...DEFAULT_MAPPING },
    saveProfileName: '',
    error: null,
  };
}

export function importWizardReducer(
  state: ImportWizardState,
  action: ImportWizardAction,
): ImportWizardState {
  switch (action.type) {
    case 'reset':
      return createInitialImportWizardState(action.accounts);

    case 'backfill_account': {
      if (state.accountId || action.accounts.length === 0) return state;
      return { ...state, accountId: action.accounts[0].id };
    }

    case 'set_account':
      return { ...state, accountId: action.accountId };

    case 'set_file':
      return {
        ...state,
        fileName: action.fileName,
        content: action.content,
        error: null,
      };

    case 'set_error':
      return { ...state, error: action.error };

    case 'apply_analyze_preview': {
      const { response } = action;
      const nextMapping = response.suggestedMapping ?? state.mapping;
      const nextAmountMode: AmountMode = response.suggestedMapping
        ? response.suggestedMapping.amountColumn
          ? 'single'
          : 'split'
        : state.amountMode;
      return {
        ...state,
        preview: response,
        rows: toEditableRows(response.rows),
        mapping: nextMapping,
        amountMode: nextAmountMode,
        step: response.fileType === 'ofx' ? 'preview' : 'mapping',
        error: null,
      };
    }

    case 'apply_profile': {
      const profile = action.profiles.find((p) => p.id === action.profileId);
      if (!profile) {
        return { ...state, selectedProfileId: action.profileId };
      }
      return {
        ...state,
        selectedProfileId: action.profileId,
        mapping: {
          dateColumn: profile.dateColumn,
          dateFormat: profile.dateFormat,
          payeeColumn: profile.payeeColumn,
          amountColumn: profile.amountColumn,
          inflowColumn: profile.inflowColumn,
          outflowColumn: profile.outflowColumn,
          invertSign: profile.invertSign,
          skipRows: profile.skipRows,
        },
        amountMode: profile.amountColumn ? 'single' : 'split',
      };
    }

    case 'update_mapping':
      return {
        ...state,
        mapping: { ...state.mapping, ...action.patch },
      };

    case 'set_amount_mode':
      return {
        ...state,
        amountMode: action.amountMode,
      };

    case 'set_save_profile_name':
      return {
        ...state,
        saveProfileName: action.name,
      };

    case 'apply_mapping_preview':
      return {
        ...state,
        preview: action.response,
        rows: toEditableRows(action.response.rows),
        step: 'preview',
        saveProfileName: action.clearSaveProfileName ? '' : state.saveProfileName,
        error: null,
      };

    case 'toggle_row_selected': {
      let changed = false;
      const nextRows = state.rows.map((row) => {
        if (row.rowKey !== action.rowKey || row.selected === action.selected) return row;
        changed = true;
        return { ...row, selected: action.selected };
      });
      return changed ? { ...state, rows: nextRows } : state;
    }

    case 'select_non_duplicates':
      return {
        ...state,
        rows: state.rows.map((row) => ({ ...row, selected: !row.isDuplicate })),
      };

    case 'deselect_all':
      return {
        ...state,
        rows: state.rows.map((row) => ({ ...row, selected: false })),
      };

    case 'edit_row': {
      let changed = false;
      const nextRows = state.rows.map((row) => {
        if (row.rowKey !== action.rowKey) return row;
        changed = true;
        return { ...row, ...action.patch };
      });
      return changed ? { ...state, rows: nextRows } : state;
    }

    case 'go_back': {
      if (state.step === 'mapping') {
        return { ...state, step: 'upload', error: null };
      }
      if (state.step === 'preview' && state.preview?.fileType === 'csv') {
        return { ...state, step: 'mapping', error: null };
      }
      return state;
    }
  }
}

export function buildAnalyzePreviewRequest(
  state: ImportWizardState,
): ImportWizardResult<ImportPreviewRequest> {
  if (!state.accountId) {
    return { ok: false, error: 'Select a target account first.' };
  }
  if (!state.content || !state.fileName) {
    return { ok: false, error: 'Please choose a CSV, OFX, or QFX file.' };
  }
  return {
    ok: true,
    payload: {
      accountId: state.accountId,
      fileName: state.fileName,
      content: state.content,
    },
  };
}

function normalizeCsvMapping(
  mapping: CsvColumnMapping,
  amountMode: AmountMode,
): CsvColumnMapping {
  return {
    ...mapping,
    amountColumn: amountMode === 'single' ? mapping.amountColumn || null : null,
    inflowColumn: amountMode === 'split' ? mapping.inflowColumn || null : null,
    outflowColumn: amountMode === 'split' ? mapping.outflowColumn || null : null,
  };
}

interface MappingPreviewPlan {
  previewRequest: ImportPreviewRequest;
  saveProfileRequest: CreateImportProfileInput | null;
}

export function buildMappingPreviewPlan(
  state: ImportWizardState,
): ImportWizardResult<MappingPreviewPlan> {
  const base = buildAnalyzePreviewRequest(state);
  if (!base.ok) return base;

  const cleanMapping = normalizeCsvMapping(state.mapping, state.amountMode);
  const trimmedProfileName = state.saveProfileName.trim();

  return {
    ok: true,
    payload: {
      previewRequest: {
        ...base.payload,
        mapping: cleanMapping,
      },
      saveProfileRequest: trimmedProfileName
        ? {
            ...cleanMapping,
            name: trimmedProfileName,
            accountId: state.accountId,
          }
        : null,
    },
  };
}

export function buildImportCommitRequest(
  state: ImportWizardState,
): ImportWizardResult<ImportCommitRequest> {
  if (!state.accountId) {
    return { ok: false, error: 'Select a target account first.' };
  }
  const chosen = state.rows.filter((row) => row.selected);
  if (chosen.length === 0) {
    return { ok: false, error: 'Select at least one transaction to import.' };
  }
  return {
    ok: true,
    payload: {
      accountId: state.accountId,
      rows: chosen.map((row) => ({
        date: row.date,
        payee: row.payee,
        notes: row.notes,
        amountCents: row.amountCents,
        categoryId: row.categoryId,
        recurringItemId: row.matchedRecurringId,
        importHash: row.importHash,
        externalId: row.externalId,
      })),
    },
  };
}

export function getImportSelectionSummary(rows: ReadonlyArray<EditableImportRow>): {
  selectedCount: number;
  duplicateCount: number;
} {
  let selectedCount = 0;
  let duplicateCount = 0;
  for (const row of rows) {
    if (row.selected) selectedCount++;
    if (row.isDuplicate) duplicateCount++;
  }
  return { selectedCount, duplicateCount };
}
