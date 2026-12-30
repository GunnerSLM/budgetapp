import React, { useEffect, useMemo, useReducer, useRef } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  Sparkles,
  Upload,
} from 'lucide-react';
import { formatCents } from '@budgetapp/shared';
import {
  useAccounts,
  useCategories,
  useCommitImport,
  useCreateImportProfile,
  useImportProfiles,
  usePreviewImport,
  useSettings,
} from '../hooks/useApi';
import { isDemoMode } from '../lib/demoMode';
import {
  buildAnalyzePreviewRequest,
  buildImportCommitRequest,
  buildMappingPreviewPlan,
  createInitialImportWizardState,
  getImportSelectionSummary,
  importWizardReducer,
  type AmountMode,
} from '../lib/importWizard';
import { Badge, Button, Input, Label, Modal, Select } from './ui';
import { CategorySelect } from './CategorySelect';

// Include text/plain and application/octet-stream alongside explicit extensions so
// iOS/Android file pickers do not grey out .ofx/.qfx bank statement files.
const STATEMENT_FILE_ACCEPT =
  '.csv,.ofx,.qfx,text/csv,text/plain,application/x-ofx,application/vnd.intu.qfx,application/octet-stream';

export function ImportModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data: accounts = [] } = useAccounts(false);
  const { data: categoryGroups = [] } = useCategories(false);
  const { data: profiles = [] } = useImportProfiles();
  const { data: settings } = useSettings();
  const previewImport = usePreviewImport();
  const commitImport = useCommitImport();
  const createProfile = useCreateImportProfile();

  const [state, dispatch] = useReducer(
    importWizardReducer,
    accounts,
    createInitialImportWizardState,
  );
  const {
    step,
    accountId,
    fileName,
    content,
    preview,
    rows,
    selectedProfileId,
    amountMode,
    mapping,
    saveProfileName,
    error,
  } = state;

  const currency = settings?.currencyCode ?? 'USD';
  const locale = settings?.locale ?? 'en-US';

  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return;
    }
    if (!wasOpenRef.current) {
      wasOpenRef.current = true;
      dispatch({ type: 'reset', accounts });
    }
  }, [open, accounts]);

  useEffect(() => {
    if (!open || accounts.length === 0) return;
    dispatch({ type: 'backfill_account', accounts });
  }, [open, accounts]);

  const demoMode = isDemoMode();

  const handleLoadSampleCsv = async () => {
    if (!demoMode) return;
    dispatch({ type: 'set_error', error: null });
    try {
      const { buildDemoSampleCsv } = await import('../demo/sampleCsv');
      const sample = buildDemoSampleCsv();
      if (accounts.some((a) => a.id === sample.recommendedAccountId)) {
        dispatch({ type: 'set_account', accountId: sample.recommendedAccountId });
      }
      dispatch({ type: 'set_file', fileName: sample.fileName, content: sample.content });
    } catch {
      dispatch({ type: 'set_error', error: 'Failed to load sample CSV.' });
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    dispatch({ type: 'set_error', error: null });
    try {
      const text = await file.text();
      dispatch({ type: 'set_file', fileName: file.name, content: text });
    } catch {
      dispatch({ type: 'set_error', error: 'Failed to read the selected file.' });
    }
  };

  const handleAnalyzeFile = async () => {
    const req = buildAnalyzePreviewRequest(state);
    if (!req.ok) {
      dispatch({ type: 'set_error', error: req.error });
      return;
    }
    dispatch({ type: 'set_error', error: null });
    try {
      const response = await previewImport.mutateAsync(req.payload);
      dispatch({ type: 'apply_analyze_preview', response });
    } catch (err) {
      dispatch({
        type: 'set_error',
        error: err instanceof Error ? err.message : 'Failed to parse file',
      });
    }
  };

  const handleRunMappingPreview = async () => {
    const plan = buildMappingPreviewPlan(state);
    if (!plan.ok) {
      dispatch({ type: 'set_error', error: plan.error });
      return;
    }
    dispatch({ type: 'set_error', error: null });
    try {
      const response = await previewImport.mutateAsync(plan.payload.previewRequest);
      if (plan.payload.saveProfileRequest) {
        await createProfile.mutateAsync(plan.payload.saveProfileRequest);
      }
      dispatch({
        type: 'apply_mapping_preview',
        response,
        clearSaveProfileName: Boolean(plan.payload.saveProfileRequest),
      });
    } catch (err) {
      dispatch({
        type: 'set_error',
        error: err instanceof Error ? err.message : 'Failed to preview CSV',
      });
    }
  };

  const { selectedCount, duplicateCount } = useMemo(
    () => getImportSelectionSummary(rows),
    [rows],
  );

  const handleCommit = async () => {
    const req = buildImportCommitRequest(state);
    if (!req.ok) {
      dispatch({ type: 'set_error', error: req.error });
      return;
    }
    dispatch({ type: 'set_error', error: null });
    try {
      await commitImport.mutateAsync(req.payload);
      onClose();
    } catch (err) {
      dispatch({
        type: 'set_error',
        error: err instanceof Error ? err.message : 'Failed to import transactions',
      });
    }
  };

  const stepSubtitle =
    step === 'upload'
      ? 'Step 1 of 3 — Choose account and CSV / OFX / QFX file'
      : step === 'mapping'
        ? 'Step 2 of 3 — Confirm CSV columns'
        : 'Step 3 of 3 — Review duplicates, rules, and categories';

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Import Bank Statement"
      subtitle={stepSubtitle}
      maxWidth="max-w-4xl"
    >
      <div className="space-y-5 min-w-0">
        {/* Body */}
        <div className="space-y-5 min-w-0">
          {accounts.length === 0 ? (
            <div className="rounded-xl bg-surface-subtle p-4 text-sm text-ink-muted">
              Create an account on the Accounts page before importing statements.
            </div>
          ) : step === 'upload' ? (
            <div className="space-y-4 max-w-lg mx-auto">
              <div>
                <Label htmlFor="imp-account">Target Account</Label>
                <Select
                  id="imp-account"
                  className="min-h-[44px] sm:min-h-0"
                  value={accountId}
                  onChange={(e) => dispatch({ type: 'set_account', accountId: e.target.value })}
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </Select>
              </div>

              <div>
                <Label htmlFor="imp-file">Statement File (.csv, .ofx, .qfx)</Label>
                <label
                  htmlFor="imp-file"
                  className="flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-border-soft bg-surface-subtle/40 px-4 py-8 sm:px-6 sm:py-10 text-center hover:border-sage/50 transition-colors cursor-pointer"
                >
                  <Upload className="h-6 w-6 text-sage" />
                  <div className="text-sm font-medium text-ink break-all">
                    {fileName || 'Tap or click to choose a bank statement'}
                  </div>
                  <div className="text-xs text-ink-muted">
                    Supports CSV exports and OFX/QFX files. Everything stays local.
                  </div>
                  <input
                    id="imp-file"
                    type="file"
                    accept={STATEMENT_FILE_ACCEPT}
                    onChange={handleFileChange}
                    className="sr-only"
                  />
                </label>
              </div>

              {demoMode && (
                <div className="flex flex-col gap-2 rounded-xl border border-border-soft bg-surface-subtle/60 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="text-xs text-ink-muted">
                    No bank file handy? Try a sample statement with rules, a duplicate, and a
                    recurring match.
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    data-demo-sample-csv="true"
                    onClick={handleLoadSampleCsv}
                    className="shrink-0 min-h-[40px] sm:min-h-0"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-sage" />
                    Load Sample CSV
                  </Button>
                </div>
              )}
            </div>
          ) : step === 'mapping' && preview ? (
            <div className="space-y-5 max-w-2xl mx-auto min-w-0">
              {profiles.length > 0 && (
                <div className="min-w-0">
                  <Label htmlFor="imp-profile">Load Saved Profile (optional)</Label>
                  <Select
                    id="imp-profile"
                    className="min-h-[44px] sm:min-h-0"
                    value={selectedProfileId}
                    onChange={(e) =>
                      dispatch({
                        type: 'apply_profile',
                        profileId: e.target.value,
                        profiles,
                      })
                    }
                  >
                    <option value="">Custom mapping</option>
                    {profiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </Select>
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="min-w-0">
                  <Label htmlFor="imp-date-col">Date Column</Label>
                  <Select
                    id="imp-date-col"
                    className="min-h-[44px] sm:min-h-0"
                    value={mapping.dateColumn}
                    onChange={(e) =>
                      dispatch({ type: 'update_mapping', patch: { dateColumn: e.target.value } })
                    }
                  >
                    {preview.detectedHeaders.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </Select>
                </div>

                <div className="min-w-0">
                  <Label htmlFor="imp-date-fmt">Date Format</Label>
                  <Select
                    id="imp-date-fmt"
                    className="min-h-[44px] sm:min-h-0"
                    value={mapping.dateFormat}
                    onChange={(e) =>
                      dispatch({ type: 'update_mapping', patch: { dateFormat: e.target.value } })
                    }
                  >
                    <option value="auto">Auto-detect (YYYY-MM-DD / MM/DD/YYYY)</option>
                    <option value="MM/DD/YYYY">MM/DD/YYYY (US)</option>
                    <option value="DD/MM/YYYY">DD/MM/YYYY (International)</option>
                  </Select>
                </div>

                <div className="min-w-0">
                  <Label htmlFor="imp-payee-col">Payee / Description Column</Label>
                  <Select
                    id="imp-payee-col"
                    className="min-h-[44px] sm:min-h-0"
                    value={mapping.payeeColumn}
                    onChange={(e) =>
                      dispatch({ type: 'update_mapping', patch: { payeeColumn: e.target.value } })
                    }
                  >
                    {preview.detectedHeaders.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </Select>
                </div>

                <div className="min-w-0">
                  <Label htmlFor="imp-amt-mode">Amount Format</Label>
                  <Select
                    id="imp-amt-mode"
                    className="min-h-[44px] sm:min-h-0"
                    value={amountMode}
                    onChange={(e) =>
                      dispatch({
                        type: 'set_amount_mode',
                        amountMode: e.target.value as AmountMode,
                      })
                    }
                  >
                    <option value="single">Single Amount column</option>
                    <option value="split">Separate Inflow / Outflow columns</option>
                  </Select>
                </div>

                {amountMode === 'single' ? (
                  <div className="min-w-0">
                    <Label htmlFor="imp-amt-col">Amount Column</Label>
                    <Select
                      id="imp-amt-col"
                      className="min-h-[44px] sm:min-h-0"
                      value={mapping.amountColumn ?? ''}
                      onChange={(e) =>
                        dispatch({
                          type: 'update_mapping',
                          patch: { amountColumn: e.target.value },
                        })
                      }
                    >
                      <option value="">Select column...</option>
                      {preview.detectedHeaders.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </Select>
                  </div>
                ) : (
                  <>
                    <div className="min-w-0">
                      <Label htmlFor="imp-inflow-col">Inflow / Credit Column</Label>
                      <Select
                        id="imp-inflow-col"
                        className="min-h-[44px] sm:min-h-0"
                        value={mapping.inflowColumn ?? ''}
                        onChange={(e) =>
                          dispatch({
                            type: 'update_mapping',
                            patch: { inflowColumn: e.target.value },
                          })
                        }
                      >
                        <option value="">None</option>
                        {preview.detectedHeaders.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div className="min-w-0">
                      <Label htmlFor="imp-outflow-col">Outflow / Debit Column</Label>
                      <Select
                        id="imp-outflow-col"
                        className="min-h-[44px] sm:min-h-0"
                        value={mapping.outflowColumn ?? ''}
                        onChange={(e) =>
                          dispatch({
                            type: 'update_mapping',
                            patch: { outflowColumn: e.target.value },
                          })
                        }
                      >
                        <option value="">None</option>
                        {preview.detectedHeaders.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </Select>
                    </div>
                  </>
                )}

                <div className="flex items-end pb-1 sm:pb-2">
                  <label className="inline-flex min-h-[44px] items-center gap-2.5 text-xs text-ink cursor-pointer sm:min-h-0 sm:gap-2">
                    <input
                      type="checkbox"
                      checked={mapping.invertSign}
                      onChange={(e) =>
                        dispatch({
                          type: 'update_mapping',
                          patch: { invertSign: e.target.checked },
                        })
                      }
                      className="h-4 w-4 shrink-0 accent-sage sm:h-auto sm:w-auto"
                    />
                    Invert amount signs (for banks where charges are positive)
                  </label>
                </div>
              </div>

              <div className="rounded-xl border border-border-soft bg-surface-subtle/50 p-4">
                <Label htmlFor="imp-save-prof">Save this mapping as a profile (optional)</Label>
                <Input
                  id="imp-save-prof"
                  className="min-h-[44px] sm:min-h-0"
                  value={saveProfileName}
                  onChange={(e) =>
                    dispatch({ type: 'set_save_profile_name', name: e.target.value })
                  }
                  placeholder="e.g., Chase Checking CSV"
                />
              </div>
            </div>
          ) : step === 'preview' && preview ? (
            <div className="space-y-4 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-subtle/60 px-3.5 py-3 sm:px-4 text-xs">
                <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                  <span className="font-semibold text-ink">
                    {selectedCount} of {rows.length} selected to import
                  </span>
                  {duplicateCount > 0 && (
                    <Badge tone="amber">
                      <AlertTriangle className="h-3 w-3" />
                      {duplicateCount} duplicate{duplicateCount === 1 ? '' : 's'} skipped
                    </Badge>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => dispatch({ type: 'select_non_duplicates' })}
                    className="min-h-[44px] py-2 sm:min-h-0 sm:py-0 text-sage hover:underline cursor-pointer font-medium"
                  >
                    Select non-duplicates
                  </button>
                  <span className="text-border-soft" aria-hidden="true">|</span>
                  <button
                    type="button"
                    onClick={() => dispatch({ type: 'deselect_all' })}
                    className="min-h-[44px] py-2 sm:min-h-0 sm:py-0 text-ink-muted hover:text-ink cursor-pointer"
                  >
                    Deselect all
                  </button>
                </div>
              </div>

              {preview.parseErrors.length > 0 && (
                <div className="rounded-xl bg-amber-soft/70 px-4 py-2.5 text-xs text-amber">
                  Skipped {preview.parseErrors.length} unparseable row(s).
                </div>
              )}

              <div className="w-full max-w-full overflow-x-auto rounded-xl border border-border-soft">
                <table className="w-full min-w-[540px] text-left text-xs">
                  <thead className="border-b border-border-soft bg-surface-subtle/50 text-ink-muted">
                    <tr>
                      <th className="px-3 py-2.5 w-10"></th>
                      <th className="px-3 py-2.5">Date</th>
                      <th className="px-3 py-2.5">Payee</th>
                      <th className="px-3 py-2.5">Category</th>
                      <th className="px-3 py-2.5 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-soft">
                    {rows.map((row) => (
                      <tr
                        key={row.rowKey}
                        className={row.selected ? 'bg-surface' : 'bg-surface-subtle/30 opacity-60'}
                      >
                        <td className="px-3 py-2.5">
                          <input
                            type="checkbox"
                            aria-label={`Select ${row.payee} on ${row.date}`}
                            checked={row.selected}
                            onChange={(e) =>
                              dispatch({
                                type: 'toggle_row_selected',
                                rowKey: row.rowKey,
                                selected: e.target.checked,
                              })
                            }
                            className="h-4 w-4 accent-sage sm:h-auto sm:w-auto"
                          />
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap tabular-nums text-ink-muted">
                          {row.date}
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="font-medium text-ink">{row.payee}</div>
                          <div className="mt-0.5 flex flex-wrap gap-1">
                            {row.isDuplicate && (
                              <Badge tone="amber">{row.duplicateReason ?? 'Duplicate'}</Badge>
                            )}
                            {row.matchedRuleId && (
                              <Badge tone="sage">
                                <Sparkles className="h-2.5 w-2.5" />
                                Rule
                              </Badge>
                            )}
                            {row.matchedRecurringName && (
                              <Badge tone="sage">
                                <CalendarClock className="h-2.5 w-2.5" />
                                {row.matchedRecurringName}
                              </Badge>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 min-w-[170px]">
                          <CategorySelect
                            groups={categoryGroups}
                            aria-label={`Category for ${row.payee}`}
                            value={row.categoryId ?? ''}
                            onChange={(e) =>
                              dispatch({
                                type: 'edit_row',
                                rowKey: row.rowKey,
                                patch: { categoryId: e.target.value || null },
                              })
                            }
                            className="py-1 text-xs"
                          />
                        </td>
                        <td
                          className={`px-3 py-2.5 text-right font-semibold whitespace-nowrap tabular-nums ${
                            row.amountCents > 0 ? 'text-sage' : 'text-ink'
                          }`}
                        >
                          {formatCents(row.amountCents, currency, locale, { showSign: true })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          {error && (
            <div className="rounded-xl bg-terracotta-soft px-4 py-2.5 text-xs text-terracotta">
              {error}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-col-reverse gap-2 border-t border-border-soft pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            {step === 'mapping' && (
              <Button
                variant="ghost"
                onClick={() => dispatch({ type: 'go_back' })}
                className="w-full min-h-[44px] sm:w-auto sm:min-h-0"
              >
                <ArrowLeft className="h-4 w-4" /> Back
              </Button>
            )}
            {step === 'preview' && preview?.fileType === 'csv' && (
              <Button
                variant="ghost"
                onClick={() => dispatch({ type: 'go_back' })}
                className="w-full min-h-[44px] sm:w-auto sm:min-h-0"
              >
                <ArrowLeft className="h-4 w-4" /> Adjust Mapping
              </Button>
            )}
          </div>

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
            <Button
              variant="secondary"
              onClick={onClose}
              className="w-full min-h-[44px] sm:w-auto sm:min-h-0"
            >
              Cancel
            </Button>
            {step === 'upload' && (
              <Button
                onClick={handleAnalyzeFile}
                disabled={previewImport.isPending || !content || !accountId}
                className="w-full min-h-[44px] sm:w-auto sm:min-h-0"
              >
                {previewImport.isPending ? 'Reading...' : 'Continue'}
              </Button>
            )}
            {step === 'mapping' && (
              <Button
                onClick={handleRunMappingPreview}
                disabled={previewImport.isPending}
                className="w-full min-h-[44px] sm:w-auto sm:min-h-0"
              >
                {previewImport.isPending ? 'Previewing...' : 'Preview Transactions'}
              </Button>
            )}
            {step === 'preview' && (
              <Button
                onClick={handleCommit}
                disabled={commitImport.isPending || selectedCount === 0}
                className="w-full min-h-[44px] sm:w-auto sm:min-h-0"
              >
                <CheckCircle2 className="h-4 w-4" />
                {commitImport.isPending
                  ? 'Importing...'
                  : `Import ${selectedCount} Transaction${selectedCount === 1 ? '' : 's'}`}
              </Button>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}
