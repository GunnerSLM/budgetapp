import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import type { ImportProfileDetail } from '@budgetapp/shared';
import {
  useDeleteImportProfile,
  useImportProfiles,
  useSettings,
  useUpdateSettings,
} from '../../hooks/useApi';
import { Card, ConfirmDialog, Label, QueryErrorState, Select } from '../../components/ui';
import { useToast } from '../../components/ToastProvider';

export function PreferencesTab() {
  const { showToast } = useToast();
  const {
    data: settings,
    isError: settingsError,
    error: settingsErr,
    refetch: refetchSettings,
  } = useSettings();
  const updateSettings = useUpdateSettings();
  const {
    data: importProfiles = [],
    isError: profilesError,
    error: profilesErr,
    refetch: refetchProfiles,
  } = useImportProfiles();
  const deleteImportProfile = useDeleteImportProfile();

  const [pendingDeleteProfile, setPendingDeleteProfile] = useState<ImportProfileDetail | null>(
    null,
  );

  const currency = settings?.currencyCode ?? 'USD';

  const handleConfirmDeleteProfile = async () => {
    if (!pendingDeleteProfile) return;
    try {
      await deleteImportProfile.mutateAsync(pendingDeleteProfile.id);
      setPendingDeleteProfile(null);
    } catch (err) {
      setPendingDeleteProfile(null);
      showToast(err instanceof Error ? err.message : 'Failed to delete import profile');
    }
  };

  return (
    <div className="space-y-5">
      {settingsError ? (
        <QueryErrorState
          title="Could not load display preferences"
          error={settingsErr}
          onRetry={() => refetchSettings()}
        />
      ) : (
        <Card className="p-4 sm:p-5 space-y-4">
          <h2 className="text-sm font-semibold text-ink">Display Preferences</h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 max-w-lg">
            <div>
              <Label htmlFor="pref-currency">Display Currency</Label>
              <Select
                id="pref-currency"
                className="min-h-[44px] sm:min-h-0"
                value={currency}
                onChange={(e) =>
                  updateSettings.mutate(
                    { currencyCode: e.target.value },
                    {
                      onError: (err) =>
                        showToast(err instanceof Error ? err.message : 'Failed to update currency'),
                    },
                  )
                }
              >
                <option value="USD">USD ($)</option>
                <option value="EUR">EUR (€)</option>
                <option value="GBP">GBP (£)</option>
                <option value="CAD">CAD ($)</option>
                <option value="AUD">AUD ($)</option>
              </Select>
            </div>
            <div>
              <Label htmlFor="pref-theme">Appearance</Label>
              <Select
                id="pref-theme"
                className="min-h-[44px] sm:min-h-0"
                value={settings?.theme ?? 'system'}
                onChange={(e) =>
                  updateSettings.mutate(
                    {
                      theme: e.target.value as 'light' | 'dark' | 'system',
                    },
                    {
                      onError: (err) =>
                        showToast(err instanceof Error ? err.message : 'Failed to update theme'),
                    },
                  )
                }
              >
                <option value="system">System</option>
                <option value="light">Light</option>
                <option value="dark">Dark</option>
              </Select>
            </div>
          </div>
        </Card>
      )}

      {profilesError ? (
        <QueryErrorState
          title="Could not load saved import profiles"
          error={profilesErr}
          onRetry={() => refetchProfiles()}
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="border-b border-border-soft px-4 py-3.5 sm:px-5">
            <h2 className="text-sm font-semibold text-ink">Saved CSV Import Profiles</h2>
            <p className="text-xs text-ink-muted mt-0.5">
              Created during CSV import so repeat bank uploads take one click.
            </p>
          </div>
          {importProfiles.length === 0 ? (
            <div className="px-4 py-6 sm:px-5 text-xs text-ink-muted">
              No saved import profiles yet. You can save one when importing a CSV file.
            </div>
          ) : (
            <div className="divide-y divide-border-soft">
              {importProfiles.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between gap-3 px-4 py-3 sm:px-5 text-sm"
                >
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-ink break-words">{p.name}</div>
                    <div className="text-xs text-ink-muted break-words">
                      Date: {p.dateColumn} · Payee: {p.payeeColumn} ·{' '}
                      {p.amountColumn
                        ? `Amount: ${p.amountColumn}`
                        : `Inflow: ${p.inflowColumn ?? '—'} / Outflow: ${p.outflowColumn ?? '—'}`}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPendingDeleteProfile(p)}
                    className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ink-muted hover:bg-terracotta-soft hover:text-terracotta cursor-pointer sm:h-auto sm:w-auto sm:rounded-lg sm:p-1.5"
                    title="Delete profile"
                    aria-label={`Delete import profile ${p.name}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      <ConfirmDialog
        open={Boolean(pendingDeleteProfile)}
        onClose={() => setPendingDeleteProfile(null)}
        onConfirm={handleConfirmDeleteProfile}
        title="Delete import profile?"
        message={`Delete saved CSV import profile "${pendingDeleteProfile?.name ?? ''}"?`}
        confirmLabel="Delete Profile"
        isPending={deleteImportProfile.isPending}
      />
    </div>
  );
}
