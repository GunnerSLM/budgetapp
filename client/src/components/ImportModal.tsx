import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  formatCents,
  type CsvColumnMapping,
  type ImportPreviewResponse,
  type ImportPreviewRow,
} from '@budgetapp/shared';
import {
  useAccounts,
  useCategories,
  useCommitImport,
  useCreateImportProfile,
  useImportProfiles,
  usePreviewImport,
  useSettings,
} from '../hooks/useApi';
import { Badge, Button, Input, Label, Modal, Select } from './ui';
import { CategorySelect } from './CategorySelect';

type Step = 'upload' | 'mapping' | 'preview';

// Include text/plain and application/octet-stream alongside explicit extensions so
// iOS/Android file pickers do not grey out .ofx/.qfx bank statement files.
const STATEMENT_FILE_ACCEPT =
  '.csv,.ofx,.qfx,text/csv,text/plain,application/x-ofx,application/vnd.intu.qfx,application/octet-stream';

interface EditableRow extends ImportPreviewRow {
  selected: boolean;
}

export function ImportModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data: accounts = [] } = useAccounts(false);
  const { data: categoryGroups = [] } = useCategories(false);
  const { data: profiles = [] } = useImportProfiles();
  const { data: settings } = useSettings();
  const previewImport = usePreviewImport();
  const commitImport = useCommitImport();
  const createProfile = useCreateImportProfile();

  const [step, setStep] = useState<Step>('upload');
  const [accountId, setAccountId] = useState('');
  const [fileName, setFileName] = useState('');
  const [content, setContent] = useState('');
  const [preview, setPreview] = useState<ImportPreviewResponse | null>(null);
  const [rows, setRows] = useState<EditableRow[]>([]);

  // CSV Mapping state
  const [selectedProfileId, setSelectedProfileId] = useState('');
  const [amountMode, setAmountMode] = useState<'single' | 'split'>('single');
  const [mapping, setMapping] = useState<CsvColumnMapping>({
    dateColumn: '',
    dateFormat: 'auto',
    payeeColumn: '',
    amountColumn: '',
    inflowColumn: null,
    outflowColumn: null,
    invertSign: false,
    skipRows: 0,
  });
  const [saveProfileName, setSaveProfileName] = useState('');
  const [error, setError] = useState<string | null>(null);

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
      setStep('upload');
      setAccountId(accounts[0]?.id ?? '');
      setFileName('');
      setContent('');
      setPreview(null);
      setRows([]);
      setSelectedProfileId('');
      setSaveProfileName('');
      setError(null);
    }
  }, [open, accounts]);

  useEffect(() => {
    if (!open || accounts.length === 0) return;
    setAccountId((prev) => prev || accounts[0]?.id || '');
  }, [open, accounts]);

  const applyPreviewData = (res: ImportPreviewResponse) => {
    setPreview(res);
    setRows(res.rows.map((r) => ({ ...r, selected: !r.isDuplicate })));
    if (res.suggestedMapping) {
      setMapping(res.suggestedMapping);
      setAmountMode(res.suggestedMapping.amountColumn ? 'single' : 'split');
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    try {
      const text = await file.text();
      setFileName(file.name);
      setContent(text);
    } catch {
      setError('Failed to read the selected file.');
    }
  };

  const handleAnalyzeFile = async () => {
    if (!accountId) {
      setError('Select a target account first.');
      return;
    }
    if (!content || !fileName) {
      setError('Please choose a CSV, OFX, or QFX file.');
      return;
    }
    setError(null);
    try {
      const res = await previewImport.mutateAsync({
        accountId,
        fileName,
        content,
      });
      applyPreviewData(res);
      if (res.fileType === 'ofx') {
        setStep('preview');
      } else {
        setStep('mapping');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse file');
    }
  };

  const handleApplyProfile = (profileId: string) => {
    setSelectedProfileId(profileId);
    const prof = profiles.find((p) => p.id === profileId);
    if (!prof) return;
    setMapping({
      dateColumn: prof.dateColumn,
      dateFormat: prof.dateFormat,
      payeeColumn: prof.payeeColumn,
      amountColumn: prof.amountColumn,
      inflowColumn: prof.inflowColumn,
      outflowColumn: prof.outflowColumn,
      invertSign: prof.invertSign,
      skipRows: prof.skipRows,
    });
    setAmountMode(prof.amountColumn ? 'single' : 'split');
  };

  const handleRunMappingPreview = async () => {
    setError(null);
    const cleanMapping: CsvColumnMapping = {
      ...mapping,
      amountColumn: amountMode === 'single' ? mapping.amountColumn || null : null,
      inflowColumn: amountMode === 'split' ? mapping.inflowColumn || null : null,
      outflowColumn: amountMode === 'split' ? mapping.outflowColumn || null : null,
    };

    try {
      const res = await previewImport.mutateAsync({
        accountId,
        fileName,
        content,
        mapping: cleanMapping,
      });
      if (saveProfileName.trim()) {
        await createProfile.mutateAsync({
          ...cleanMapping,
          name: saveProfileName.trim(),
          accountId,
        });
        setSaveProfileName('');
      }
      setPreview(res);
      setRows(res.rows.map((r) => ({ ...r, selected: !r.isDuplicate })));
      setStep('preview');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to preview CSV');
    }
  };

  const selectedCount = useMemo(() => rows.filter((r) => r.selected).length, [rows]);
  const duplicateCount = useMemo(() => rows.filter((r) => r.isDuplicate).length, [rows]);

  const handleCommit = async () => {
    const chosen = rows.filter((r) => r.selected);
    if (chosen.length === 0) {
      setError('Select at least one transaction to import.');
      return;
    }
    setError(null);
    try {
      await commitImport.mutateAsync({
        accountId,
        rows: chosen.map((r) => ({
          date: r.date,
          payee: r.payee,
          notes: r.notes,
          amountCents: r.amountCents,
          categoryId: r.categoryId,
          recurringItemId: r.matchedRecurringId,
          importHash: r.importHash,
          externalId: r.externalId,
        })),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to import transactions');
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
                  onChange={(e) => setAccountId(e.target.value)}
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
                    onChange={(e) => handleApplyProfile(e.target.value)}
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
                    onChange={(e) => setMapping({ ...mapping, dateColumn: e.target.value })}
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
                    onChange={(e) => setMapping({ ...mapping, dateFormat: e.target.value })}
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
                    onChange={(e) => setMapping({ ...mapping, payeeColumn: e.target.value })}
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
                    onChange={(e) => setAmountMode(e.target.value as 'single' | 'split')}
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
                      onChange={(e) => setMapping({ ...mapping, amountColumn: e.target.value })}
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
                        onChange={(e) => setMapping({ ...mapping, inflowColumn: e.target.value })}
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
                        onChange={(e) => setMapping({ ...mapping, outflowColumn: e.target.value })}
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
                      onChange={(e) => setMapping({ ...mapping, invertSign: e.target.checked })}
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
                  onChange={(e) => setSaveProfileName(e.target.value)}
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
                    onClick={() => setRows(rows.map((r) => ({ ...r, selected: !r.isDuplicate })))}
                    className="min-h-[44px] py-2 sm:min-h-0 sm:py-0 text-sage hover:underline cursor-pointer font-medium"
                  >
                    Select non-duplicates
                  </button>
                  <span className="text-border-soft" aria-hidden="true">|</span>
                  <button
                    type="button"
                    onClick={() => setRows(rows.map((r) => ({ ...r, selected: false })))}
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
                    {rows.map((row, idx) => (
                      <tr
                        key={row.rowKey}
                        className={row.selected ? 'bg-surface' : 'bg-surface-subtle/30 opacity-60'}
                      >
                        <td className="px-3 py-2.5">
                          <input
                            type="checkbox"
                            aria-label={`Select ${row.payee} on ${row.date}`}
                            checked={row.selected}
                            onChange={(e) => {
                              const next = [...rows];
                              next[idx] = { ...next[idx], selected: e.target.checked };
                              setRows(next);
                            }}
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
                            onChange={(e) => {
                              const next = [...rows];
                              next[idx] = { ...next[idx], categoryId: e.target.value || null };
                              setRows(next);
                            }}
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
                onClick={() => setStep('upload')}
                className="w-full min-h-[44px] sm:w-auto sm:min-h-0"
              >
                <ArrowLeft className="h-4 w-4" /> Back
              </Button>
            )}
            {step === 'preview' && preview?.fileType === 'csv' && (
              <Button
                variant="ghost"
                onClick={() => setStep('mapping')}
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
