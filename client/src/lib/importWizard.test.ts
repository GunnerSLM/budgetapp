import { describe, expect, it } from 'vitest';
import type {
  ImportPreviewResponse,
  ImportPreviewRow,
  ImportProfileDetail,
} from '@budgetapp/shared';
import {
  buildAnalyzePreviewRequest,
  buildImportCommitRequest,
  buildMappingPreviewPlan,
  createInitialImportWizardState,
  getImportSelectionSummary,
  importWizardReducer,
} from './importWizard';

const ACCOUNTS = [
  { id: 'acc-checking', name: 'Checking' },
  { id: 'acc-savings', name: 'Savings' },
];

function makePreviewRow(overrides: Partial<ImportPreviewRow> = {}): ImportPreviewRow {
  return {
    rowKey: 'row-1',
    date: '2026-04-10',
    originalPayee: 'TRADER JOES #123',
    payee: 'Trader Joes',
    notes: null,
    amountCents: -5425,
    categoryId: 'cat-groceries',
    categoryName: 'Groceries',
    isDuplicate: false,
    duplicateReason: null,
    matchedRuleId: null,
    matchedRecurringId: null,
    matchedRecurringName: null,
    importHash: 'hash-1',
    externalId: null,
    ...overrides,
  };
}

function makeCsvPreviewResponse(
  overrides: Partial<ImportPreviewResponse> = {},
): ImportPreviewResponse {
  return {
    fileType: 'csv',
    detectedHeaders: ['Date', 'Description', 'Amount'],
    suggestedMapping: {
      dateColumn: 'Date',
      dateFormat: 'auto',
      payeeColumn: 'Description',
      amountColumn: 'Amount',
      inflowColumn: null,
      outflowColumn: null,
      invertSign: false,
      skipRows: 0,
    },
    rows: [makePreviewRow()],
    parseErrors: [],
    ...overrides,
  };
}

describe('importWizard: initialization, account backfill & step transitions', () => {
  it('initializes on the upload step and backfills accountId only when empty', () => {
    const empty = createInitialImportWizardState([]);
    expect(empty.step).toBe('upload');
    expect(empty.accountId).toBe('');

    const backfilled = importWizardReducer(empty, {
      type: 'backfill_account',
      accounts: ACCOUNTS,
    });
    expect(backfilled.accountId).toBe('acc-checking');

    // Does not overwrite a Member's chosen account and preserves reference
    const chosen = importWizardReducer(backfilled, {
      type: 'set_account',
      accountId: 'acc-savings',
    });
    const afterRefetch = importWizardReducer(chosen, {
      type: 'backfill_account',
      accounts: ACCOUNTS,
    });
    expect(afterRefetch).toBe(chosen);
    expect(afterRefetch.accountId).toBe('acc-savings');
  });

  it('validates account and file before building an analyze preview request', () => {
    const empty = createInitialImportWizardState([]);
    expect(buildAnalyzePreviewRequest(empty)).toEqual({
      ok: false,
      error: 'Select a target account first.',
    });

    const withAccount = createInitialImportWizardState(ACCOUNTS);
    expect(buildAnalyzePreviewRequest(withAccount)).toEqual({
      ok: false,
      error: 'Please choose a CSV, OFX, or QFX file.',
    });

    const ready = importWizardReducer(withAccount, {
      type: 'set_file',
      fileName: 'checking.csv',
      content: 'Date,Description,Amount\n2026-04-10,Coffee,-4.50',
    });
    expect(buildAnalyzePreviewRequest(ready)).toEqual({
      ok: true,
      payload: {
        accountId: 'acc-checking',
        fileName: 'checking.csv',
        content: 'Date,Description,Amount\n2026-04-10,Coffee,-4.50',
      },
    });
  });

  it('routes CSV analysis to mapping with suggested mapping & amountMode, and supports back navigation', () => {
    const initial = importWizardReducer(createInitialImportWizardState(ACCOUNTS), {
      type: 'set_file',
      fileName: 'statement.csv',
      content: 'Date,Description,Credit,Debit\n2026-04-10,Payroll,2500,',
    });

    const splitResponse = makeCsvPreviewResponse({
      detectedHeaders: ['Date', 'Description', 'Credit', 'Debit'],
      suggestedMapping: {
        dateColumn: 'Date',
        dateFormat: 'auto',
        payeeColumn: 'Description',
        amountColumn: null,
        inflowColumn: 'Credit',
        outflowColumn: 'Debit',
        invertSign: false,
        skipRows: 0,
      },
    });

    const mapped = importWizardReducer(initial, {
      type: 'apply_analyze_preview',
      response: splitResponse,
    });
    expect(mapped.step).toBe('mapping');
    expect(mapped.amountMode).toBe('split');
    expect(mapped.mapping.inflowColumn).toBe('Credit');
    expect(mapped.mapping.outflowColumn).toBe('Debit');

    const backToUpload = importWizardReducer(mapped, { type: 'go_back' });
    expect(backToUpload.step).toBe('upload');
    expect(importWizardReducer(backToUpload, { type: 'go_back' })).toBe(backToUpload);
  });

  it('routes OFX analysis directly to preview and does not navigate back into CSV mapping', () => {
    const initial = importWizardReducer(createInitialImportWizardState(ACCOUNTS), {
      type: 'set_file',
      fileName: 'statement.ofx',
      content: '<OFX>...</OFX>',
    });

    const ofxResponse: ImportPreviewResponse = {
      fileType: 'ofx',
      detectedHeaders: [],
      suggestedMapping: null,
      rows: [makePreviewRow({ externalId: 'FITID-1' })],
      parseErrors: [],
    };

    const previewed = importWizardReducer(initial, {
      type: 'apply_analyze_preview',
      response: ofxResponse,
    });
    expect(previewed.step).toBe('preview');
    expect(previewed.rows).toHaveLength(1);
    expect(importWizardReducer(previewed, { type: 'go_back' })).toBe(previewed);
  });
});

describe('importWizard: saved-profile hydration & mapping edits', () => {
  const PROFILES: ImportProfileDetail[] = [
    {
      id: 'prof-single',
      name: 'Chase Single Amount',
      accountId: 'acc-checking',
      dateColumn: 'Posting Date',
      dateFormat: 'MM/DD/YYYY',
      payeeColumn: 'Description',
      amountColumn: 'Amount',
      inflowColumn: null,
      outflowColumn: null,
      invertSign: true,
      skipRows: 1,
    },
    {
      id: 'prof-split',
      name: 'Credit Union Split',
      accountId: 'acc-checking',
      dateColumn: 'Date',
      dateFormat: 'DD/MM/YYYY',
      payeeColumn: 'Memo',
      amountColumn: null,
      inflowColumn: 'Credit',
      outflowColumn: 'Debit',
      invertSign: false,
      skipRows: 0,
    },
  ];

  it('hydrates single-column and split debit/credit saved profiles and preserves custom mapping when cleared', () => {
    const start = createInitialImportWizardState(ACCOUNTS);

    const withSingle = importWizardReducer(start, {
      type: 'apply_profile',
      profileId: 'prof-single',
      profiles: PROFILES,
    });
    expect(withSingle.selectedProfileId).toBe('prof-single');
    expect(withSingle.amountMode).toBe('single');
    expect(withSingle.mapping).toEqual({
      dateColumn: 'Posting Date',
      dateFormat: 'MM/DD/YYYY',
      payeeColumn: 'Description',
      amountColumn: 'Amount',
      inflowColumn: null,
      outflowColumn: null,
      invertSign: true,
      skipRows: 1,
    });

    const withSplit = importWizardReducer(withSingle, {
      type: 'apply_profile',
      profileId: 'prof-split',
      profiles: PROFILES,
    });
    expect(withSplit.selectedProfileId).toBe('prof-split');
    expect(withSplit.amountMode).toBe('split');
    expect(withSplit.mapping).toEqual({
      dateColumn: 'Date',
      dateFormat: 'DD/MM/YYYY',
      payeeColumn: 'Memo',
      amountColumn: null,
      inflowColumn: 'Credit',
      outflowColumn: 'Debit',
      invertSign: false,
      skipRows: 0,
    });

    // Clearing back to "Custom mapping" keeps the current mapping intact
    const cleared = importWizardReducer(withSplit, {
      type: 'apply_profile',
      profileId: '',
      profiles: PROFILES,
    });
    expect(cleared.selectedProfileId).toBe('');
    expect(cleared.amountMode).toBe('split');
    expect(cleared.mapping).toEqual(withSplit.mapping);
  });

  it('updates mapping fields, amountMode, and saveProfileName cleanly', () => {
    const start = createInitialImportWizardState(ACCOUNTS);
    const updated = importWizardReducer(
      importWizardReducer(
        importWizardReducer(start, {
          type: 'update_mapping',
          patch: { dateColumn: 'TxDate', invertSign: true },
        }),
        { type: 'set_amount_mode', amountMode: 'split' },
      ),
      { type: 'set_save_profile_name', name: 'My Bank CSV' },
    );

    expect(updated.mapping.dateColumn).toBe('TxDate');
    expect(updated.mapping.invertSign).toBe(true);
    expect(updated.amountMode).toBe('split');
    expect(updated.saveProfileName).toBe('My Bank CSV');
  });
});

describe('importWizard: single-vs-split normalization & mapping preview plan', () => {
  it('normalizes single-amount mode by clearing inflow/outflow columns and builds optional profile payload', () => {
    let state = createInitialImportWizardState(ACCOUNTS);
    state = importWizardReducer(state, {
      type: 'set_file',
      fileName: 'chase.csv',
      content: 'Date,Desc,Amt,Credit,Debit\n2026-04-10,Coffee,-5.00,,',
    });
    state = importWizardReducer(state, {
      type: 'update_mapping',
      patch: {
        dateColumn: 'Date',
        dateFormat: 'MM/DD/YYYY',
        payeeColumn: 'Desc',
        amountColumn: 'Amt',
        inflowColumn: 'Credit',
        outflowColumn: 'Debit',
        invertSign: true,
        skipRows: 0,
      },
    });
    state = importWizardReducer(state, { type: 'set_amount_mode', amountMode: 'single' });
    state = importWizardReducer(state, {
      type: 'set_save_profile_name',
      name: '  Chase Checking CSV  ',
    });

    const plan = buildMappingPreviewPlan(state);
    expect(plan).toEqual({
      ok: true,
      payload: {
        previewRequest: {
          accountId: 'acc-checking',
          fileName: 'chase.csv',
          content: 'Date,Desc,Amt,Credit,Debit\n2026-04-10,Coffee,-5.00,,',
          mapping: {
            dateColumn: 'Date',
            dateFormat: 'MM/DD/YYYY',
            payeeColumn: 'Desc',
            amountColumn: 'Amt',
            inflowColumn: null,
            outflowColumn: null,
            invertSign: true,
            skipRows: 0,
          },
        },
        saveProfileRequest: {
          name: 'Chase Checking CSV',
          accountId: 'acc-checking',
          dateColumn: 'Date',
          dateFormat: 'MM/DD/YYYY',
          payeeColumn: 'Desc',
          amountColumn: 'Amt',
          inflowColumn: null,
          outflowColumn: null,
          invertSign: true,
          skipRows: 0,
        },
      },
    });
  });

  it('normalizes split debit/credit mode by clearing amountColumn and omits saveProfileRequest when blank', () => {
    let state = createInitialImportWizardState(ACCOUNTS);
    state = importWizardReducer(state, {
      type: 'set_file',
      fileName: 'cu.csv',
      content: 'Date,Memo,Credit,Debit\n2026-04-10,Rent,,1800.00',
    });
    state = importWizardReducer(state, {
      type: 'update_mapping',
      patch: {
        dateColumn: 'Date',
        dateFormat: 'auto',
        payeeColumn: 'Memo',
        amountColumn: 'StaleAmount',
        inflowColumn: 'Credit',
        outflowColumn: 'Debit',
        invertSign: false,
        skipRows: 0,
      },
    });
    state = importWizardReducer(state, { type: 'set_amount_mode', amountMode: 'split' });
    state = importWizardReducer(state, { type: 'set_save_profile_name', name: '   ' });

    const plan = buildMappingPreviewPlan(state);
    expect(plan).toEqual({
      ok: true,
      payload: {
        previewRequest: {
          accountId: 'acc-checking',
          fileName: 'cu.csv',
          content: 'Date,Memo,Credit,Debit\n2026-04-10,Rent,,1800.00',
          mapping: {
            dateColumn: 'Date',
            dateFormat: 'auto',
            payeeColumn: 'Memo',
            amountColumn: null,
            inflowColumn: 'Credit',
            outflowColumn: 'Debit',
            invertSign: false,
            skipRows: 0,
          },
        },
        saveProfileRequest: null,
      },
    });
  });

  it('transitions to preview on apply_mapping_preview, clears saveProfileName when requested, and navigates back to mapping', () => {
    let state = createInitialImportWizardState(ACCOUNTS);
    state = importWizardReducer(state, { type: 'set_save_profile_name', name: 'My Profile' });

    const previewed = importWizardReducer(state, {
      type: 'apply_mapping_preview',
      response: makeCsvPreviewResponse(),
      clearSaveProfileName: true,
    });
    expect(previewed.step).toBe('preview');
    expect(previewed.saveProfileName).toBe('');
    expect(previewed.rows).toHaveLength(1);

    const backToMapping = importWizardReducer(previewed, { type: 'go_back' });
    expect(backToMapping.step).toBe('mapping');
  });
});

describe('importWizard: duplicate selection & bulk toggles', () => {
  it('auto-deselects duplicate rows on preview hydration and supports individual and bulk toggles', () => {
    const response = makeCsvPreviewResponse({
      rows: [
        makePreviewRow({ rowKey: 'r-1', payee: 'Fresh Coffee', isDuplicate: false }),
        makePreviewRow({
          rowKey: 'r-2',
          payee: 'Already Imported',
          isDuplicate: true,
          duplicateReason: 'Matches existing transaction',
        }),
        makePreviewRow({ rowKey: 'r-3', payee: 'Bookstore', isDuplicate: false }),
      ],
    });

    const previewed = importWizardReducer(createInitialImportWizardState(ACCOUNTS), {
      type: 'apply_mapping_preview',
      response,
    });

    expect(previewed.rows.map((r) => [r.rowKey, r.selected])).toEqual([
      ['r-1', true],
      ['r-2', false],
      ['r-3', true],
    ]);
    expect(getImportSelectionSummary(previewed.rows)).toEqual({
      selectedCount: 2,
      duplicateCount: 1,
    });

    // Manually opt a duplicate row back in
    const optedIn = importWizardReducer(previewed, {
      type: 'toggle_row_selected',
      rowKey: 'r-2',
      selected: true,
    });
    expect(getImportSelectionSummary(optedIn.rows)).toEqual({
      selectedCount: 3,
      duplicateCount: 1,
    });

    // Deselect all
    const noneSelected = importWizardReducer(optedIn, { type: 'deselect_all' });
    expect(getImportSelectionSummary(noneSelected.rows)).toEqual({
      selectedCount: 0,
      duplicateCount: 1,
    });

    // Restore non-duplicates only
    const restored = importWizardReducer(noneSelected, { type: 'select_non_duplicates' });
    expect(restored.rows.map((r) => [r.rowKey, r.selected])).toEqual([
      ['r-1', true],
      ['r-2', false],
      ['r-3', true],
    ]);
  });
});

describe('importWizard: inline row edits, commit payload & reset', () => {
  it('applies inline row edits and builds a filtered commit payload with only selected rows', () => {
    const response = makeCsvPreviewResponse({
      rows: [
        makePreviewRow({
          rowKey: 'r-1',
          date: '2026-04-10',
          payee: 'Trader Joes',
          notes: 'old note',
          amountCents: -5425,
          categoryId: null,
          matchedRecurringId: 'rec-1',
          importHash: 'hash-1',
          externalId: null,
          isDuplicate: false,
        }),
        makePreviewRow({
          rowKey: 'r-2',
          date: '2026-04-11',
          payee: 'Duplicate Rent',
          amountCents: -180000,
          categoryId: 'cat-rent',
          importHash: 'hash-2',
          externalId: 'FITID-2',
          isDuplicate: true,
        }),
        makePreviewRow({
          rowKey: 'r-3',
          date: '2026-04-12',
          payee: 'Payroll',
          notes: null,
          amountCents: 250000,
          categoryId: 'cat-salary',
          matchedRecurringId: null,
          importHash: 'hash-3',
          externalId: 'FITID-3',
          isDuplicate: false,
        }),
      ],
    });

    let state = importWizardReducer(createInitialImportWizardState(ACCOUNTS), {
      type: 'apply_mapping_preview',
      response,
    });

    // Inline edits on r-1 (assign category, rename payee, update notes)
    state = importWizardReducer(state, {
      type: 'edit_row',
      rowKey: 'r-1',
      patch: { categoryId: 'cat-groceries', payee: 'Trader Joes Market', notes: 'weekly shop' },
    });
    // Clear category on r-3
    state = importWizardReducer(state, {
      type: 'edit_row',
      rowKey: 'r-3',
      patch: { categoryId: null },
    });
    // Editing an unknown rowKey is a no-op
    expect(
      importWizardReducer(state, {
        type: 'edit_row',
        rowKey: 'does-not-exist',
        patch: { categoryId: 'cat-x' },
      }),
    ).toBe(state);

    expect(buildImportCommitRequest(state)).toEqual({
      ok: true,
      payload: {
        accountId: 'acc-checking',
        rows: [
          {
            date: '2026-04-10',
            payee: 'Trader Joes Market',
            notes: 'weekly shop',
            amountCents: -5425,
            categoryId: 'cat-groceries',
            recurringItemId: 'rec-1',
            importHash: 'hash-1',
            externalId: null,
          },
          {
            date: '2026-04-12',
            payee: 'Payroll',
            notes: null,
            amountCents: 250000,
            categoryId: null,
            recurringItemId: null,
            importHash: 'hash-3',
            externalId: 'FITID-3',
          },
        ],
      },
    });
  });

  it('rejects commit when no rows are selected or no account is selected, and resets cleanly on modal reopen', () => {
    const response = makeCsvPreviewResponse({
      rows: [makePreviewRow({ rowKey: 'r-1', isDuplicate: true })],
    });

    const previewed = importWizardReducer(createInitialImportWizardState(ACCOUNTS), {
      type: 'apply_mapping_preview',
      response,
    });
    expect(buildImportCommitRequest(previewed)).toEqual({
      ok: false,
      error: 'Select at least one transaction to import.',
    });

    const noAccount = importWizardReducer(
      importWizardReducer(previewed, { type: 'toggle_row_selected', rowKey: 'r-1', selected: true }),
      { type: 'set_account', accountId: '' },
    );
    expect(buildImportCommitRequest(noAccount)).toEqual({
      ok: false,
      error: 'Select a target account first.',
    });

    const reset = importWizardReducer(previewed, { type: 'reset', accounts: ACCOUNTS });
    expect(reset.step).toBe('upload');
    expect(reset.accountId).toBe('acc-checking');
    expect(reset.rows).toEqual([]);
    expect(reset.preview).toBeNull();
    expect(reset.error).toBeNull();
  });
});
