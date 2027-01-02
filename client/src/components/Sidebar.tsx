import { useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import {
  LayoutDashboard,
  PieChart,
  ReceiptText,
  Landmark,
  TrendingUp,
  Settings,
  Plus,
  Sun,
  Moon,
  Leaf,
  MoreHorizontal,
  Table2,
} from 'lucide-react';
import type { Member } from '@budgetapp/shared';
import { Button, Modal } from './ui';
import { isDemoMode } from '../lib/demoMode';
import { getMobilePageTitle, resolveMobileTab } from '../lib/mobileNav';

const NAV_ITEMS = [
  { to: '/', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/budget', label: 'Budget', icon: PieChart },
  { to: '/transactions', label: 'Transactions', icon: ReceiptText },
  { to: '/accounts', label: 'Accounts', icon: Landmark },
  { to: '/trends', label: 'Trends', icon: TrendingUp },
];

const MORE_SHEET_ITEMS = [
  { to: '/accounts', label: 'Accounts', icon: Landmark },
  { to: '/trends', label: 'Trends', icon: TrendingUp },
  { to: '/settings', label: 'Settings', icon: Settings },
];

type SidebarMember = Pick<Member, 'displayName' | 'role'>;

function SidebarContent({
  member,
  showOwnerLink,
  onOpenQuickAdd,
  isDark,
  onToggleTheme,
  onNavigate,
}: {
  member?: SidebarMember | null;
  showOwnerLink: boolean;
  onOpenQuickAdd: () => void;
  isDark: boolean;
  onToggleTheme: () => void;
  onNavigate?: () => void;
}) {
  const memberSubtitle = member?.displayName?.trim() || 'Household';

  return (
    <>
      <div className="flex items-center gap-2.5 px-2 mb-6">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sage-soft text-sage">
          <Leaf className="h-5 w-5" />
        </div>
        <div className="min-w-0">
          <div className="text-sm font-semibold tracking-tight text-ink">BudgetApp</div>
          <div className="truncate text-[11px] text-ink-muted" title={memberSubtitle}>
            {memberSubtitle}
          </div>
        </div>
      </div>

      <Button
        onClick={() => {
          onNavigate?.();
          onOpenQuickAdd();
        }}
        className="w-full mb-6 justify-between px-3.5 py-2.5"
      >
        <span className="flex items-center gap-2">
          <Plus className="h-4 w-4" />
          Add Transaction
        </span>
        <kbd className="rounded bg-white/20 px-1.5 py-0.5 text-[10px] font-medium">N</kbd>
      </Button>

      <nav className="flex-1 space-y-1" aria-label="Primary navigation">
        {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            onClick={onNavigate}
            className={({ isActive }) =>
              `flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${
                isActive
                  ? 'bg-surface-subtle text-ink'
                  : 'text-ink-muted hover:bg-surface-subtle/60 hover:text-ink'
              }`
            }
          >
            <Icon className="h-4 w-4" />
            {label}
          </NavLink>
        ))}
      </nav>

      <div className="mt-4 pt-4 border-t border-border-soft space-y-1">
        {showOwnerLink && (
          <NavLink
            to="/owner/data"
            onClick={onNavigate}
            className={({ isActive }) =>
              `flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs font-medium transition-colors ${
                isActive
                  ? 'bg-surface-subtle text-ink'
                  : 'text-ink-muted hover:bg-surface-subtle/60 hover:text-ink'
              }`
            }
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <Table2 className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">Database Inspector</span>
            </span>
            <span className="shrink-0 rounded-md bg-sage-soft px-1.5 py-0.5 text-[10px] font-medium text-sage">
              Owner
            </span>
          </NavLink>
        )}
        <NavLink
          to="/settings"
          onClick={onNavigate}
          className={({ isActive }) =>
            `flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition-colors ${
              isActive
                ? 'bg-surface-subtle text-ink'
                : 'text-ink-muted hover:bg-surface-subtle/60 hover:text-ink'
            }`
          }
        >
          <Settings className="h-4 w-4" />
          Settings
        </NavLink>
        <button
          type="button"
          data-theme-toggle=""
          onClick={onToggleTheme}
          className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium text-ink-muted hover:bg-surface-subtle/60 hover:text-ink transition-colors cursor-pointer"
        >
          {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          {isDark ? 'Light mode' : 'Dark mode'}
        </button>
      </div>
    </>
  );
}

function MoreSheet({
  open,
  onClose,
  isDark,
  onToggleTheme,
  showOwnerLink,
}: {
  open: boolean;
  onClose: () => void;
  isDark: boolean;
  onToggleTheme: () => void;
  showOwnerLink: boolean;
}) {
  return (
    <Modal open={open} onClose={onClose} title="More" maxWidth="max-w-md">
      <nav className="space-y-1" aria-label="More navigation">
        {MORE_SHEET_ITEMS.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            onClick={onClose}
            className={({ isActive }) =>
              `flex min-h-[48px] items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors ${
                isActive
                  ? 'bg-sage-soft text-sage font-semibold'
                  : 'text-ink hover:bg-surface-subtle'
              }`
            }
          >
            <Icon className="h-5 w-5" />
            {label}
          </NavLink>
        ))}
        {showOwnerLink && (
          <NavLink
            to="/owner/data"
            onClick={onClose}
            className={({ isActive }) =>
              `flex min-h-[48px] items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors ${
                isActive
                  ? 'bg-sage-soft text-sage font-semibold'
                  : 'text-ink hover:bg-surface-subtle'
              }`
            }
          >
            <span className="flex items-center gap-3">
              <Table2 className="h-5 w-5" />
              Database Inspector
            </span>
            <span className="rounded-md bg-sage-soft px-1.5 py-0.5 text-[11px] font-medium text-sage">
              Owner
            </span>
          </NavLink>
        )}
      </nav>

      <div className="mt-3 border-t border-border-soft pt-3">
        <button
          type="button"
          data-theme-toggle=""
          onClick={onToggleTheme}
          className="flex min-h-[48px] w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium text-ink hover:bg-surface-subtle transition-colors cursor-pointer"
        >
          {isDark ? <Sun className="h-5 w-5 text-ink-muted" /> : <Moon className="h-5 w-5 text-ink-muted" />}
          {isDark ? 'Switch to light mode' : 'Switch to dark mode'}
        </button>
      </div>
    </Modal>
  );
}

export function Sidebar({
  member,
  onOpenQuickAdd,
  isDark,
  onToggleTheme,
}: {
  member?: SidebarMember | null;
  onOpenQuickAdd: () => void;
  isDark: boolean;
  onToggleTheme: () => void;
}) {
  const [moreOpen, setMoreOpen] = useState(false);
  const location = useLocation();
  const activeTab = resolveMobileTab(location.pathname);
  const mobileTitle = getMobilePageTitle(location.pathname);
  const showOwnerLink = member?.role === 'owner' && !isDemoMode();

  // Close More sheet on route change
  useEffect(() => {
    setMoreOpen(false);
  }, [location.pathname]);

  // Close More sheet if viewport crosses into desktop breakpoint so scroll lock never sticks
  useEffect(() => {
    if (!moreOpen) return;
    const media = window.matchMedia('(min-width: 768px)');
    const onChange = (e: MediaQueryListEvent) => {
      if (e.matches) setMoreOpen(false);
    };
    if (media.matches) {
      setMoreOpen(false);
      return;
    }
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [moreOpen]);

  const tabClass = (isActive: boolean) =>
    `flex h-full flex-col items-center justify-center gap-1 rounded-xl text-[11px] transition-colors ${
      isActive ? 'text-sage font-semibold' : 'text-ink-muted hover:text-ink font-medium'
    }`;

  return (
    <>
      {/* Compact mobile top bar */}
      <header className="sticky top-[var(--demo-bar-h,0px)] z-30 flex items-center justify-between border-b border-border-soft bg-surface/95 px-4 pt-[calc(0.625rem+env(safe-area-inset-top))] pb-2.5 backdrop-blur-md md:hidden">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-sage-soft text-sage">
            <Leaf className="h-4 w-4" />
          </div>
          <span className="text-sm font-semibold tracking-tight text-ink">BudgetApp</span>
          <span className="text-border-soft" aria-hidden="true">
            /
          </span>
          <span className="truncate text-sm font-medium text-ink-muted">{mobileTitle}</span>
        </div>
      </header>

      {/* Fixed 5-slot mobile bottom tab bar */}
      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-border-soft bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden"
      >
        <div className="grid h-16 grid-cols-5 items-center px-1">
          <NavLink to="/" end className={tabClass(activeTab === 'overview')}>
            <span
              className={`flex h-7 w-11 items-center justify-center rounded-full transition-colors ${
                activeTab === 'overview' ? 'bg-sage-soft' : ''
              }`}
            >
              <LayoutDashboard className="h-5 w-5" />
            </span>
            <span>Overview</span>
          </NavLink>

          <NavLink to="/budget" className={tabClass(activeTab === 'budget')}>
            <span
              className={`flex h-7 w-11 items-center justify-center rounded-full transition-colors ${
                activeTab === 'budget' ? 'bg-sage-soft' : ''
              }`}
            >
              <PieChart className="h-5 w-5" />
            </span>
            <span>Budget</span>
          </NavLink>

          <div className="flex items-center justify-center">
            <button
              type="button"
              onClick={onOpenQuickAdd}
              aria-label="Add transaction"
              className="flex h-11 w-11 items-center justify-center rounded-full bg-sage text-white shadow-sm transition-transform hover:opacity-92 active:scale-95 cursor-pointer"
            >
              <Plus className="h-6 w-6" />
            </button>
          </div>

          <NavLink to="/transactions" className={tabClass(activeTab === 'transactions')}>
            <span
              className={`flex h-7 w-11 items-center justify-center rounded-full transition-colors ${
                activeTab === 'transactions' ? 'bg-sage-soft' : ''
              }`}
            >
              <ReceiptText className="h-5 w-5" />
            </span>
            <span>Transactions</span>
          </NavLink>

          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            aria-haspopup="dialog"
            aria-expanded={moreOpen}
            aria-current={activeTab === 'more' ? 'page' : undefined}
            className={`${tabClass(activeTab === 'more' || moreOpen)} cursor-pointer`}
          >
            <span
              className={`flex h-7 w-11 items-center justify-center rounded-full transition-colors ${
                activeTab === 'more' || moreOpen ? 'bg-sage-soft' : ''
              }`}
            >
              <MoreHorizontal className="h-5 w-5" />
            </span>
            <span>More</span>
          </button>
        </div>
      </nav>

      {/* Accessible More bottom sheet */}
      <MoreSheet
        open={moreOpen}
        onClose={() => setMoreOpen(false)}
        isDark={isDark}
        onToggleTheme={onToggleTheme}
        showOwnerLink={showOwnerLink}
      />

      {/* Desktop persistent sidebar */}
      <aside className="hidden md:flex md:sticky md:top-[var(--demo-bar-h,0px)] md:h-[calc(100vh-var(--demo-bar-h,0px))] w-60 shrink-0 flex-col border-r border-border-soft bg-surface/80 px-4 py-5">
        <SidebarContent
          member={member}
          showOwnerLink={showOwnerLink}
          onOpenQuickAdd={onOpenQuickAdd}
          isDark={isDark}
          onToggleTheme={onToggleTheme}
        />
      </aside>
    </>
  );
}
