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
  Menu,
  X,
} from 'lucide-react';
import { Button } from './ui';

const NAV_ITEMS = [
  { to: '/', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/budget', label: 'Budget', icon: PieChart },
  { to: '/transactions', label: 'Transactions', icon: ReceiptText },
  { to: '/accounts', label: 'Accounts', icon: Landmark },
  { to: '/trends', label: 'Trends', icon: TrendingUp },
];

function SidebarContent({
  onOpenQuickAdd,
  isDark,
  onToggleTheme,
  onNavigate,
}: {
  onOpenQuickAdd: () => void;
  isDark: boolean;
  onToggleTheme: () => void;
  onNavigate?: () => void;
}) {
  return (
    <>
      <div className="flex items-center gap-2.5 px-2 mb-6">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sage-soft text-sage">
          <Leaf className="h-5 w-5" />
        </div>
        <div>
          <div className="text-sm font-semibold tracking-tight text-ink">BudgetApp</div>
          <div className="text-[11px] text-ink-muted">Local personal ledger</div>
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

export function Sidebar({
  onOpenQuickAdd,
  isDark,
  onToggleTheme,
}: {
  onOpenQuickAdd: () => void;
  isDark: boolean;
  onToggleTheme: () => void;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();

  // Close mobile drawer on route change
  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  // Close mobile drawer on Escape
  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileOpen]);

  return (
    <>
      {/* Mobile top bar */}
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-border-soft bg-surface/95 px-4 py-3 backdrop-blur-sm md:hidden">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="rounded-xl p-2 text-ink-muted hover:bg-surface-subtle hover:text-ink cursor-pointer"
            aria-label="Open navigation menu"
          >
            <Menu className="h-5 w-5" />
          </button>
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-sage-soft text-sage">
              <Leaf className="h-4 w-4" />
            </div>
            <span className="text-sm font-semibold tracking-tight text-ink">BudgetApp</span>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onToggleTheme}
            className="rounded-xl p-2 text-ink-muted hover:bg-surface-subtle hover:text-ink cursor-pointer"
            aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
          <Button size="sm" onClick={onOpenQuickAdd} aria-label="Add transaction">
            <Plus className="h-4 w-4" />
            <span className="hidden sm:inline">Add</span>
          </Button>
        </div>
      </header>

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <div
          data-overlay-open="true"
          className="fixed inset-0 z-40 flex md:hidden bg-black/35 backdrop-blur-[2px]"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setMobileOpen(false);
          }}
        >
          <aside className="relative flex h-full w-64 max-w-[82vw] flex-col border-r border-border-soft bg-surface px-4 py-5 shadow-2xl">
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="absolute right-3 top-4 rounded-lg p-1.5 text-ink-muted hover:bg-surface-subtle hover:text-ink cursor-pointer"
              aria-label="Close navigation menu"
            >
              <X className="h-4 w-4" />
            </button>
            <SidebarContent
              onOpenQuickAdd={onOpenQuickAdd}
              isDark={isDark}
              onToggleTheme={onToggleTheme}
              onNavigate={() => setMobileOpen(false)}
            />
          </aside>
        </div>
      )}

      {/* Desktop persistent sidebar */}
      <aside className="hidden md:flex md:sticky md:top-0 md:h-screen w-60 shrink-0 flex-col border-r border-border-soft bg-surface/80 px-4 py-5">
        <SidebarContent
          onOpenQuickAdd={onOpenQuickAdd}
          isDark={isDark}
          onToggleTheme={onToggleTheme}
        />
      </aside>
    </>
  );
}
