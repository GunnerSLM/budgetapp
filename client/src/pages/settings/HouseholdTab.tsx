import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Database, Download, Shield, Table2, Trash2, UserCheck, UserX, Users } from 'lucide-react';
import { formatDisplayDate, type Member } from '@budgetapp/shared';
import {
  useDeleteOwnerMember,
  useDownloadOwnerBackup,
  useMe,
  useOwnerMembers,
  useSettings,
  useUpdateOwnerMember,
} from '../../hooks/useApi';
import { Badge, Button, Card, ConfirmDialog, QueryErrorState } from '../../components/ui';
import { PageSkeleton } from '../../components/Skeletons';
import { useToast } from '../../components/ToastProvider';
import { triggerBrowserDownload } from '../../lib/browserDownload';

function OwnerHouseholdControls({ currentMemberId, locale }: { currentMemberId: string; locale: string }) {
  const { showToast } = useToast();
  const {
    data: membersList = [],
    isLoading: membersLoading,
    isError: membersError,
    error: membersErr,
    refetch: refetchMembers,
  } = useOwnerMembers(true);
  const updateOwnerMember = useUpdateOwnerMember();
  const deleteOwnerMember = useDeleteOwnerMember();
  const downloadOwnerBackup = useDownloadOwnerBackup();

  const [pendingDeleteMember, setPendingDeleteMember] = useState<Member | null>(null);
  const [togglingMemberId, setTogglingMemberId] = useState<string | null>(null);

  const handleToggleMemberActive = async (member: Member) => {
    setTogglingMemberId(member.id);
    try {
      await updateOwnerMember.mutateAsync({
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
      await deleteOwnerMember.mutateAsync(pendingDeleteMember.id);
      showToast(`Removed ${pendingDeleteMember.displayName} from the Household.`, 'success');
      setPendingDeleteMember(null);
    } catch (err) {
      setPendingDeleteMember(null);
      showToast(err instanceof Error ? err.message : 'Failed to remove Member');
    }
  };

  const handleDownloadBackup = async () => {
    try {
      const { blob, filename } = await downloadOwnerBackup.mutateAsync();
      triggerBrowserDownload(blob, filename);
      showToast(`Downloaded ${filename}`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to download database backup');
    }
  };

  return (
    <>
      {membersError ? (
        <QueryErrorState
          title="Could not load Household Members"
          error={membersErr}
          onRetry={() => refetchMembers()}
        />
      ) : (
        <Card className="overflow-hidden">
        <div className="border-b border-border-soft px-4 py-3.5 sm:px-5 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-ink flex items-center gap-2">
              <Users className="h-4 w-4 text-ink-muted" />
              Household Members
            </h2>
            <p className="text-xs text-ink-muted mt-0.5">
              New identities authenticated by your reverse proxy are provisioned automatically.
              Deactivate or remove Members to revoke access.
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
              const isSelf = member.id === currentMemberId;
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
      )}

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
            disabled={downloadOwnerBackup.isPending}
            onClick={handleDownloadBackup}
          >
            <Download className="h-3.5 w-3.5" />
            {downloadOwnerBackup.isPending ? 'Preparing backup...' : 'Download database backup'}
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
              Browse raw SQLite tables, row counts, and migration metadata across the Household
              database (read-only).
            </p>
          </div>
          <Link
            to="/owner/data"
            className="inline-flex w-full min-h-[44px] items-center justify-center gap-2 rounded-xl border border-border-soft bg-surface px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-surface-subtle sm:w-auto sm:min-h-0"
          >
            <Table2 className="h-3.5 w-3.5" />
            Open Database Inspector
          </Link>
        </div>
      </Card>

      <ConfirmDialog
        open={Boolean(pendingDeleteMember)}
        onClose={() => setPendingDeleteMember(null)}
        onConfirm={handleConfirmDeleteMember}
        title="Remove Member?"
        message={`Remove "${pendingDeleteMember?.displayName ?? ''}" (${pendingDeleteMember?.externalIdentity ?? ''}) from this Household? If they authenticate through the reverse proxy again, they will be provisioned as a new Member.`}
        confirmLabel="Remove Member"
        isPending={deleteOwnerMember.isPending}
      />
    </>
  );
}

export function HouseholdTab() {
  const { data: settings } = useSettings();
  const { data: me, isLoading: meLoading, isError: meError, error: meErr, refetch: refetchMe } = useMe();
  const locale = settings?.locale ?? 'en-US';

  return (
    <div className="space-y-5">
      {meError ? (
        <QueryErrorState
          title="Could not load your Member profile"
          error={meErr}
          onRetry={() => refetchMe()}
        />
      ) : (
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
      )}

      {me?.role === 'owner' && <OwnerHouseholdControls currentMemberId={me.id} locale={locale} />}
    </div>
  );
}
