import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  CalendarClock,
  Check,
  Database,
  Download,
  FolderPlus,
  Pencil,
  Plus,
  RefreshCw,
  Shield,
  Sparkles,
  Table2,
  Trash2,
  UserCheck,
  UserX,
  Users,
} from 'lucide-react';
import {
  formatCents,
  formatDisplayDate,
  type CategorizationRuleDetail,
  type Category,
  type CategoryGroupWithCategories,
  type ImportProfileDetail,
  type Member,
  type RecurringItemDetail,
} from '@budgetapp/shared';
import {
  useAccounts,
  useAdminMembers,
  useApplyRules,
  useCategories,
  useDeleteAdminMember,
  useDeleteImportProfile,
  useImportProfiles,
  useLogRecurring,
  useMe,
  useRecurring,
  useRules,
  useSettings,
  useUpdateAdminMember,
  useUpdateSettings,
} from '../hooks/useApi';
import { CategoryModal } from '../components/CategoryModal';
import { CategoryGroupModal } from '../components/CategoryGroupModal';
import { RuleModal } from '../components/RuleModal';
import { RecurringModal } from '../components/RecurringModal';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  DEFAULT_CATEGORY_COLOR,
  Label,
  Select,
} from '../components/ui';
import { PageSkeleton } from '../components/Skeletons';
import { useToast } from '../components/ToastProvider';
import { api } from '../lib/api';

type Tab = 'categories' | 'rules' | 'recurring' | 'preferences' | 'household';
const VALID_TABS: Tab[] = ['categories', 'rules', 'recurring', 'preferences', 'household'];

export function SettingsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get('tab') as Tab | null;
  const tab: Tab = tabParam && VALID_TABS.includes(tabParam) ? tabParam : 'categories';
  const setTab = (nextTab: Tab) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('tab', nextTab);
      return next;
    });
  };
  const [applyBanner, setApplyBanner] = useState<string | null>(null);
  const { showToast } = useToast();
  const [pendingDeleteProfile, setPendingDeleteProfile] = useState<ImportProfileDetail | null>(
    null,
  );
  const [pendingDeleteMember, setPendingDeleteMember] = useState<Member | null>(null);
  const [togglingMemberId, setTogglingMemberId] = useState<string | null>(null);
  const [downloadingBackup, setDownloadingBackup] = useState(false);

  const { data: me, isLoading: meLoading } = useMe();
  const isOwner = me?.role === 'owner';
  const { data: membersList = [], isLoading: membersLoading } = useAdminMembers(isOwner);
  const updateAdminMember = useUpdateAdminMember();
  const deleteAdminMember = useDeleteAdminMember();

  const { data: settings } = useSettings();
  const updateSettings = useUpdateSettings();
  const { data: groups = [], isLoading: catsLoading } = useCategories(false);
  const { data: accounts = [] } = useAccounts(false);
  const { data: rules = [], isLoading: rulesLoading } = useRules();
  const applyRules = useApplyRules();
  const { data: recurring = [], isLoading: recLoading } = useRecurring();
  const logRecurring = useLogRecurring();
  const { data: importProfiles = [] } = useImportProfiles();
  const deleteImportProfile = useDeleteImportProfile();

  const [catModalOpen, setCatModalOpen] = useState(false);
  const [editingCat, setEditingCat] = useState<Category | null>(null);
  const [defaultGroupId, setDefaultGroupId] = useState<string | undefined>(undefined);

  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<CategoryGroupWithCategories | null>(null);

  const [ruleModalOpen, setRuleModalOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<CategorizationRuleDetail | null>(null);

  const [recModalOpen, setRecModalOpen] = useState(false);
  const [editingRec, setEditingRec] = useState<RecurringItemDetail | null>(null);
  const [loggingId, setLoggingId] = useState<string | null>(null);

  const currency = settings?.currencyCode ?? 'USD';
  const locale = settings?.locale ?? 'en-US';

  const handleApplyRules = async () => {
    setApplyBanner(null);
    try {
      const res = await applyRules.mutateAsync();
      setApplyBanner(
        res.updatedCount === 0
          ? 'No uncategorized transactions matched your active rules.'
          : `Updated ${res.updatedCount} uncategorized transaction${res.updatedCount === 1 ? '' : 's'}.`,
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to apply rules');
    }
  };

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

  const handleToggleMemberActive = async (member: Member) => {
    setTogglingMemberId(member.id);
    try {
      await updateAdminMember.mutateAsync({
        id: member.id,
        input: { isActive: !member.isActive },
      });
      showToast(
        member.isActive
          ? `${member.displayName} has been deactivated.`
          : `${member.displayName} has been reactivated.`,
        'success',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update Member');
    } finally {
      setTogglingMemberId(null);
    }
  };

  const handleConfirmDeleteMember = async () => {
    if (!pendingDeleteMember) return;
    try {
      await deleteAdminMember.mutateAsync(pendingDeleteMember.id);
      showToast(`Removed ${pendingDeleteMember.displayName} from the Household.`, 'success');
      setPendingDeleteMember(null);
    } catch (err) {
      setPendingDeleteMember(null);
      showToast(err instanceof Error ? err.message : 'Failed to remove Member');
    }
  };

  const handleDownloadBackup = async () => {
    setDownloadingBackup(true);
    try {
      const { blob, filename } = await api.downloadAdminBackup();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast(`Downloaded ${filename}`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to download database backup');
    } finally {
      setDownloadingBackup(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Settings</h1>
        <p className="text-sm text-ink-muted mt-0.5">
          Manage categories, auto-categorization rules, recurring bills, household members, and
          preferences.
        </p>
      </div>

      {/* Segmented tabs */}
      <div
        role="tablist"
        aria-label="Settings sections"
        className="flex w-full max-w-full gap-1 overflow-x-auto rounded-2xl border border-border-soft bg-surface p-1 sm:inline-flex sm:w-auto sm:flex-wrap"
      >
        {(
          [
            ['categories', 'Categories'],
            ['rules', `Rules (${rules.length})`],
            ['recurring', `Recurring (${recurring.length})`],
            ['preferences', 'Preferences & Imports'],
            ['household', isOwner ? `Household (${membersList.length})` : 'Household'],
          ] as [Tab, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`shrink-0 whitespace-nowrap rounded-xl px-4 py-2.5 min-h-[44px] sm:min-h-0 sm:py-2 text-xs font-semibold transition-colors cursor-pointer ${
              tab === id ? 'bg-surface-subtle text-ink' : 'text-ink-muted hover:text-ink'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* TAB: Categories */}
      {tab === 'categories' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-ink-muted">
              Customize expense groups, default monthly limits, and rollover sinking funds.
            </p>
            <Button
              variant="secondary"
              size="sm"
              className="w-full min-h-[44px] sm:w-auto sm:min-h-0"
              onClick={() => {
                setEditingGroup(null);
                setGroupModalOpen(true);
              }}
            >
              <FolderPlus className="h-4 w-4" />
              New Group
            </Button>
          </div>

          {catsLoading ? (
            <PageSkeleton cards={0} rows={4} />
          ) : (
            <div className="space-y-4">
              {groups.map((group) => (
                <Card key={group.id} className="overflow-hidden">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-soft bg-surface-subtle/40 px-4 py-2.5 sm:px-5 sm:py-3">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold text-ink break-words">{group.name}</h3>
                      <Badge tone={group.kind === 'income' ? 'sage' : 'neutral'}>
                        {group.kind}
                      </Badge>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingGroup(group);
                          setGroupModalOpen(true);
                        }}
                        className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-ink-muted hover:bg-surface-subtle hover:text-ink cursor-pointer sm:h-auto sm:w-auto sm:rounded-lg sm:p-1"
                        aria-label={`Edit ${group.name} group`}
                      >
                        <Pencil className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingCat(null);
                        setDefaultGroupId(group.id);
                        setCatModalOpen(true);
                      }}
                      className="inline-flex min-h-[44px] items-center gap-1 rounded-xl px-3 py-2 text-xs font-medium text-sage hover:bg-sage-soft cursor-pointer sm:min-h-0 sm:rounded-lg sm:px-2 sm:py-1"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add Category
                    </button>
                  </div>

                  {group.categories.length === 0 ? (
                    <div className="px-4 py-4 sm:px-5 text-xs text-ink-muted">No categories yet.</div>
                  ) : (
                    <div className="divide-y divide-border-soft">
                      {group.categories.map((cat) => (
                        <div
                          key={cat.id}
                          className="flex items-center justify-between gap-3 px-4 py-2.5 sm:px-5 sm:py-3 text-sm"
                        >
                          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
                            <span
                              className="h-2.5 w-2.5 shrink-0 rounded-full"
                              style={{ backgroundColor: cat.color ?? DEFAULT_CATEGORY_COLOR }}
                            />
                            <span className="font-medium text-ink break-words">{cat.name}</span>
                            {cat.rolloverEnabled && (
                              <Badge tone="sage">
                                <RefreshCw className="h-2.5 w-2.5" />
                                Rollover
                              </Badge>
                            )}
                          </div>
                          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
                            {group.kind === 'expense' && (
                              <span className="text-xs text-ink-muted tabular-nums">
                                {formatCents(cat.defaultMonthlyLimitCents, currency, locale)} / mo
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setEditingCat(cat);
                                setDefaultGroupId(cat.groupId);
                                setCatModalOpen(true);
                              }}
                              className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-ink-muted hover:bg-surface-subtle hover:text-ink cursor-pointer sm:h-auto sm:w-auto sm:rounded-lg sm:p-1.5"
                              aria-label={`Edit ${cat.name} category`}
                            >
                              <Pencil className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB: Auto-Categorization Rules */}
      {tab === 'rules' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-ink-muted">
              Rules run automatically during CSV/OFX imports and can be applied to uncategorized
              transactions anytime.
            </p>
            <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
              <Button
                variant="secondary"
                size="sm"
                className="flex-1 min-h-[44px] sm:flex-initial sm:min-h-0"
                onClick={handleApplyRules}
                disabled={applyRules.isPending || rules.length === 0}
              >
                <Sparkles className="h-3.5 w-3.5 text-sage" />
                {applyRules.isPending ? 'Applying...' : 'Apply to Uncategorized'}
              </Button>
              <Button
                size="sm"
                className="flex-1 min-h-[44px] sm:flex-initial sm:min-h-0"
                onClick={() => {
                  setEditingRule(null);
                  setRuleModalOpen(true);
                }}
              >
                <Plus className="h-4 w-4" />
                New Rule
              </Button>
            </div>
          </div>

          {applyBanner && (
            <div className="rounded-xl bg-sage-soft px-4 py-2.5 text-xs font-medium text-sage">
              {applyBanner}
            </div>
          )}

          {rulesLoading ? (
            <PageSkeleton cards={0} rows={4} />
          ) : rules.length === 0 ? (
            <Card className="p-8 text-center">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-sage-soft text-sage mb-3">
                <Sparkles className="h-5 w-5" />
              </div>
              <h3 className="text-sm font-semibold text-ink">No auto-categorization rules yet</h3>
              <p className="text-xs text-ink-muted mt-1 max-w-sm mx-auto">
                Create rules like &ldquo;if payee contains TRADER JOE → Groceries&rdquo; to save
                time on every import.
              </p>
            </Card>
          ) : (
            <Card className="divide-y divide-border-soft overflow-hidden">
              {rules.map((rule) => (
                <div
                  key={rule.id}
                  className={`flex items-center justify-between gap-3 px-4 py-3.5 sm:px-5 ${
                    rule.isActive ? '' : 'opacity-55'
                  }`}
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="text-xs text-ink-muted uppercase tracking-wide">
                        {rule.matchField} {rule.matchType.replace('_', ' ')}
                      </span>
                      <code className="break-all rounded-lg bg-surface-subtle px-2 py-0.5 text-xs font-semibold text-ink">
                        {rule.pattern}
                      </code>
                      {!rule.isActive && <Badge>Paused</Badge>}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                      {rule.assignCategoryName && (
                        <span>
                          Category: <strong className="text-ink">{rule.assignCategoryName}</strong>
                        </span>
                      )}
                      {rule.renamePayee && (
                        <span>
                          Rename to: <strong className="text-ink">{rule.renamePayee}</strong>
                        </span>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setEditingRule(rule);
                      setRuleModalOpen(true);
                    }}
                    className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ink-muted hover:bg-surface-subtle hover:text-ink cursor-pointer sm:h-auto sm:w-auto sm:rounded-lg sm:p-1.5"
                    aria-label={`Edit rule matching ${rule.pattern}`}
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </Card>
          )}
        </div>
      )}

      {/* TAB: Recurring Bills & Income */}
      {tab === 'recurring' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-ink-muted">
              Track expected recurring bills and paychecks. They appear on Overview with one-click
              logging and auto-match on CSV/OFX import.
            </p>
            <Button
              size="sm"
              className="w-full min-h-[44px] sm:w-auto sm:min-h-0"
              disabled={accounts.length === 0}
              onClick={() => {
                setEditingRec(null);
                setRecModalOpen(true);
              }}
            >
              <Plus className="h-4 w-4" />
              New Recurring Item
            </Button>
          </div>

          {recLoading ? (
            <PageSkeleton cards={0} rows={4} />
          ) : recurring.length === 0 ? (
            <Card className="p-8 text-center">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-sage-soft text-sage mb-3">
                <CalendarClock className="h-5 w-5" />
              </div>
              <h3 className="text-sm font-semibold text-ink">No recurring bills or income</h3>
              <p className="text-xs text-ink-muted mt-1 max-w-sm mx-auto">
                Add rent, subscriptions, utilities, or paychecks to see upcoming reminders on your
                Overview screen.
              </p>
            </Card>
          ) : (
            <Card className="divide-y divide-border-soft overflow-hidden">
              {recurring.map((item) => (
                <div
                  key={item.id}
                  className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5 ${
                    item.isActive ? '' : 'opacity-55'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-ink">{item.name}</span>
                      <Badge>{item.cadence}</Badge>
                      {item.categoryName && <Badge>{item.categoryName}</Badge>}
                      {!item.isActive && <Badge tone="amber">Paused</Badge>}
                    </div>
                    <div className="mt-0.5 text-xs text-ink-muted break-words">
                      Next due {formatDisplayDate(item.nextDueDate, locale)}
                      {item.accountName ? ` · ${item.accountName}` : ''} · Match keyword:{' '}
                      <code className="break-all">{item.payeePattern}</code>
                    </div>
                  </div>

                  <div className="flex w-full items-center justify-between gap-2 sm:w-auto sm:justify-end">
                    <span
                      className={`text-sm font-semibold tabular-nums mr-1 ${
                        item.amountCents > 0 ? 'text-sage' : 'text-ink'
                      }`}
                    >
                      {formatCents(item.amountCents, currency, locale, { showSign: true })}
                    </span>
                    <div className="flex items-center gap-1.5 sm:gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        className="min-h-[44px] sm:min-h-0"
                        disabled={loggingId === item.id}
                        onClick={async () => {
                          setLoggingId(item.id);
                          try {
                            await logRecurring.mutateAsync({ id: item.id });
                            showToast(`Logged "${item.name}"`, 'success');
                          } catch (err) {
                            showToast(
                              err instanceof Error ? err.message : 'Failed to log recurring item',
                            );
                          } finally {
                            setLoggingId(null);
                          }
                        }}
                      >
                        <Check className="h-3.5 w-3.5 text-sage" />
                        Log
                      </Button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingRec(item);
                          setRecModalOpen(true);
                        }}
                        className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ink-muted hover:bg-surface-subtle hover:text-ink cursor-pointer sm:h-auto sm:w-auto sm:rounded-lg sm:p-1.5"
                        aria-label={`Edit recurring item ${item.name}`}
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </Card>
          )}
        </div>
      )}

      {/* TAB: Preferences & Import Profiles */}
      {tab === 'preferences' && (
        <div className="space-y-5">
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
                          showToast(
                            err instanceof Error ? err.message : 'Failed to update currency',
                          ),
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
        </div>
      )}

      {/* TAB: Household & Members */}
      {tab === 'household' && (
        <div className="space-y-5">
          <Card className="p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-ink">Your Member Profile</h2>
                <p className="text-xs text-ink-muted mt-0.5">
                  Authenticated via reverse proxy identity headers.
                </p>
              </div>
              {me && (
                <Badge tone={me.role === 'owner' ? 'sage' : 'neutral'}>
                  <Shield className="h-3 w-3" />
                  {me.role === 'owner' ? 'Owner' : 'Member'}
                </Badge>
              )}
            </div>

            {meLoading ? (
              <PageSkeleton />
            ) : me ? (
              <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-sm">
                <div className="rounded-xl border border-border-soft bg-surface-subtle/50 px-3.5 py-2.5">
                  <dt className="text-xs text-ink-muted">Display Name</dt>
                  <dd className="font-medium text-ink mt-0.5 break-words">{me.displayName}</dd>
                </div>
                <div className="rounded-xl border border-border-soft bg-surface-subtle/50 px-3.5 py-2.5">
                  <dt className="text-xs text-ink-muted">Identity</dt>
                  <dd className="font-medium text-ink mt-0.5 break-all">{me.externalIdentity}</dd>
                </div>
                <div className="rounded-xl border border-border-soft bg-surface-subtle/50 px-3.5 py-2.5">
                  <dt className="text-xs text-ink-muted">Email</dt>
                  <dd className="font-medium text-ink mt-0.5 break-all">{me.email ?? '—'}</dd>
                </div>
              </dl>
            ) : (
              <p className="text-xs text-ink-muted">Unable to load your Member profile.</p>
            )}
          </Card>

          {isOwner && (
            <>
              <Card className="overflow-hidden">
                <div className="border-b border-border-soft px-4 py-3.5 sm:px-5 flex items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-ink flex items-center gap-2">
                      <Users className="h-4 w-4 text-ink-muted" />
                      Household Members
                    </h2>
                    <p className="text-xs text-ink-muted mt-0.5">
                      New identities authenticated by your reverse proxy are provisioned
                      automatically. Deactivate or remove Members to revoke access.
                    </p>
                  </div>
                </div>

                {membersLoading ? (
                  <div className="p-4 sm:p-5">
                    <PageSkeleton />
                  </div>
                ) : membersList.length === 0 ? (
                  <div className="px-4 py-6 sm:px-5 text-xs text-ink-muted">
                    No Members provisioned yet.
                  </div>
                ) : (
                  <div className="divide-y divide-border-soft">
                    {membersList.map((member) => {
                      const isSelf = member.id === me?.id;
                      return (
                        <div
                          key={member.id}
                          className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5 text-sm"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-medium text-ink break-words">
                                {member.displayName}
                              </span>
                              <Badge tone={member.role === 'owner' ? 'sage' : 'neutral'}>
                                {member.role === 'owner' ? 'Owner' : 'Member'}
                              </Badge>
                              {!member.isActive && <Badge tone="terracotta">Deactivated</Badge>}
                              {isSelf && <Badge tone="neutral">You</Badge>}
                            </div>
                            <div className="text-xs text-ink-muted mt-0.5 break-all">
                              {member.externalIdentity}
                              {member.email ? ` · ${member.email}` : ''} · Joined{' '}
                              {formatDisplayDate(member.createdAt.slice(0, 10), locale)}
                            </div>
                          </div>

                          {!isSelf && (
                            <div className="flex w-full items-center justify-end gap-2 sm:w-auto">
                              <Button
                                variant="secondary"
                                size="sm"
                                className="min-h-[44px] sm:min-h-0"
                                disabled={togglingMemberId === member.id}
                                onClick={() => handleToggleMemberActive(member)}
                              >
                                {member.isActive ? (
                                  <>
                                    <UserX className="h-3.5 w-3.5 text-amber" />
                                    Deactivate
                                  </>
                                ) : (
                                  <>
                                    <UserCheck className="h-3.5 w-3.5 text-sage" />
                                    Reactivate
                                  </>
                                )}
                              </Button>
                              <button
                                type="button"
                                onClick={() => setPendingDeleteMember(member)}
                                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ink-muted hover:bg-terracotta-soft hover:text-terracotta cursor-pointer sm:h-auto sm:w-auto sm:rounded-lg sm:p-1.5"
                                title="Remove Member"
                                aria-label={`Remove Member ${member.displayName}`}
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </Card>

              <Card className="p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="min-w-0">
                    <h2 className="text-sm font-semibold text-ink flex items-center gap-2">
                      <Database className="h-4 w-4 text-ink-muted shrink-0" />
                      Database Backup
                    </h2>
                    <p className="text-xs text-ink-muted mt-0.5">
                      Download a consistent SQLite snapshot of the live Household database without
                      interrupting active sessions.
                    </p>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    className="w-full min-h-[44px] sm:w-auto sm:min-h-0"
                    disabled={downloadingBackup}
                    onClick={handleDownloadBackup}
                  >
                    <Download className="h-3.5 w-3.5" />
                    {downloadingBackup ? 'Preparing backup...' : 'Download database backup'}
                  </Button>
                </div>
              </Card>

              <Card className="p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="min-w-0">
                    <h2 className="text-sm font-semibold text-ink flex items-center gap-2">
                      <Table2 className="h-4 w-4 text-ink-muted shrink-0" />
                      Database Inspector
                    </h2>
                    <p className="text-xs text-ink-muted mt-0.5">
                      Browse raw SQLite tables, row counts, and migration metadata across the
                      Household database (read-only).
                    </p>
                  </div>
                  <Link
                    to="/admin/data"
                    className="inline-flex w-full min-h-[44px] items-center justify-center gap-2 rounded-xl border border-border-soft bg-surface px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-surface-subtle sm:w-auto sm:min-h-0"
                  >
                    <Table2 className="h-3.5 w-3.5" />
                    Open Database Inspector
                  </Link>
                </div>
              </Card>
            </>
          )}
        </div>
      )}

      <CategoryModal
        open={catModalOpen}
        onClose={() => setCatModalOpen(false)}
        groups={groups}
        category={editingCat}
        defaultGroupId={defaultGroupId}
      />

      <CategoryGroupModal
        open={groupModalOpen}
        onClose={() => setGroupModalOpen(false)}
        group={editingGroup}
      />

      <RuleModal
        open={ruleModalOpen}
        onClose={() => setRuleModalOpen(false)}
        groups={groups}
        rule={editingRule}
      />

      <RecurringModal
        open={recModalOpen}
        onClose={() => setRecModalOpen(false)}
        accounts={accounts}
        groups={groups}
        item={editingRec}
      />

      <ConfirmDialog
        open={Boolean(pendingDeleteProfile)}
        onClose={() => setPendingDeleteProfile(null)}
        onConfirm={handleConfirmDeleteProfile}
        title="Delete import profile?"
        message={`Delete saved CSV import profile "${pendingDeleteProfile?.name ?? ''}"?`}
        confirmLabel="Delete Profile"
        isPending={deleteImportProfile.isPending}
      />

      <ConfirmDialog
        open={Boolean(pendingDeleteMember)}
        onClose={() => setPendingDeleteMember(null)}
        onConfirm={handleConfirmDeleteMember}
        title="Remove Member?"
        message={`Remove "${pendingDeleteMember?.displayName ?? ''}" (${pendingDeleteMember?.externalIdentity ?? ''}) from this Household? If they authenticate through the reverse proxy again, they will be provisioned as a new Member.`}
        confirmLabel="Remove Member"
        isPending={deleteAdminMember.isPending}
      />
    </div>
  );
}
