import { lazy, Suspense, useEffect, useState, type CSSProperties } from 'react';
import { BrowserRouter, HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Sidebar } from './components/Sidebar';
import { QuickAddModal } from './components/QuickAddModal';
import { ShortcutsModal } from './components/ShortcutsModal';
import { ToastProvider } from './components/ToastProvider';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthRequiredGate } from './components/AuthRequiredGate';
import { PageSkeleton } from './components/Skeletons';
import { useMe, useSettings, useUpdateSettings } from './hooks/useApi';
import { hasOpenOverlay, resolveKeyboardShortcut } from './lib/keyboardShortcuts';
import { syncThemeColorMeta } from './lib/themeColor';

const THEME_STORAGE_KEY = 'budgetapp-theme';
const DEMO_BAR_STYLE = { '--demo-bar-h': '40px' } as CSSProperties;

function readCachedTheme(demoMode: boolean): string {
  if (demoMode) return 'light';
  try {
    return window.localStorage.getItem(THEME_STORAGE_KEY) || 'system';
  } catch {
    return 'system';
  }
}

function writeCachedTheme(demoMode: boolean, pref: string): void {
  if (demoMode) return;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, pref);
  } catch {
    // ignore storage restrictions
  }
}

const DemoTopBar =
  import.meta.env.VITE_DEMO_MODE === 'true'
    ? lazy(() => import('./components/DemoTopBar').then((m) => ({ default: m.DemoTopBar })))
    : null;

const OverviewPage = lazy(() =>
  import('./pages/OverviewPage').then((m) => ({ default: m.OverviewPage })),
);
const BudgetPage = lazy(() =>
  import('./pages/BudgetPage').then((m) => ({ default: m.BudgetPage })),
);
const AccountsPage = lazy(() =>
  import('./pages/AccountsPage').then((m) => ({ default: m.AccountsPage })),
);
const TransactionsPage = lazy(() =>
  import('./pages/TransactionsPage').then((m) => ({ default: m.TransactionsPage })),
);
const TrendsPage = lazy(() =>
  import('./pages/TrendsPage').then((m) => ({ default: m.TrendsPage })),
);
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })),
);
const DatabaseInspectorPage = lazy(() =>
  import('./pages/DatabaseInspectorPage').then((m) => ({ default: m.DatabaseInspectorPage })),
);

function AppShell() {
  const location = useLocation();
  const { data: me } = useMe();
  const { data: settings } = useSettings();
  const updateSettings = useUpdateSettings();

  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickAddMode, setQuickAddMode] = useState<'expense' | 'income' | 'transfer'>('expense');
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [isDark, setIsDark] = useState(() => document.documentElement.classList.contains('dark'));

  const demoMode = import.meta.env.VITE_DEMO_MODE === 'true';

  // Sync theme with settings / system preference and cache in localStorage (non-demo only) to prevent FOUC
  useEffect(() => {
    const pref = settings?.theme;
    if (pref) {
      writeCachedTheme(demoMode, pref);
    }
    const effectivePref = pref ?? readCachedTheme(demoMode);
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const compute = () => (effectivePref === 'system' ? media.matches : effectivePref === 'dark');
    const apply = () => {
      const dark = compute();
      setIsDark(dark);
      document.documentElement.classList.toggle('dark', dark);
      syncThemeColorMeta(dark);
    };
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [demoMode, settings?.theme]);

  // Global keyboard shortcuts ('n' for Quick-Add, '?' for Shortcuts help)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const action = resolveKeyboardShortcut(e, {
        pathname: location.pathname,
        hasOpenOverlay: hasOpenOverlay(),
      });
      if (action === 'quick-add' && !quickAddOpen) {
        e.preventDefault();
        setQuickAddMode('expense');
        setQuickAddOpen(true);
      } else if (action === 'open-shortcuts-help' && !shortcutsOpen) {
        e.preventDefault();
        setShortcutsOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [location.pathname, quickAddOpen, shortcutsOpen]);

  const handleToggleTheme = () => {
    const prevDark = isDark;
    const prevTheme = settings?.theme ?? (demoMode ? 'light' : 'system');
    const next = prevDark ? 'light' : 'dark';
    setIsDark(!prevDark);
    document.documentElement.classList.toggle('dark', !prevDark);
    syncThemeColorMeta(!prevDark);
    writeCachedTheme(demoMode, next);
    updateSettings.mutate(
      { theme: next },
      {
        onError: () => {
          setIsDark(prevDark);
          document.documentElement.classList.toggle('dark', prevDark);
          syncThemeColorMeta(prevDark);
          writeCachedTheme(demoMode, prevTheme);
        },
      },
    );
  };

  const openQuickAdd = (mode: 'expense' | 'income' | 'transfer' = 'expense') => {
    setQuickAddMode(mode);
    setQuickAddOpen(true);
  };

  return (
    <div className="flex min-h-[calc(100vh-var(--demo-bar-h,0px))] flex-col md:flex-row bg-canvas text-ink">
      <Sidebar
        member={me}
        onOpenQuickAdd={() => openQuickAdd('expense')}
        isDark={isDark}
        onToggleTheme={handleToggleTheme}
      />

      <main className="flex-1 min-w-0 overflow-y-auto">
        <div className="mx-auto max-w-5xl px-4 pt-6 pb-[calc(5.5rem+env(safe-area-inset-bottom))] sm:px-6 sm:pt-8 md:pb-8">
          <ErrorBoundary>
            <Suspense fallback={<PageSkeleton />}>
              <Routes>
                <Route
                  path="/"
                  element={<OverviewPage onOpenQuickAdd={() => openQuickAdd('expense')} />}
                />
                <Route path="/budget" element={<BudgetPage />} />
                <Route
                  path="/transactions"
                  element={<TransactionsPage onOpenQuickAdd={() => openQuickAdd('expense')} />}
                />
                <Route
                  path="/accounts"
                  element={<AccountsPage onOpenTransfer={() => openQuickAdd('transfer')} />}
                />
                <Route
                  path="/trends"
                  element={<TrendsPage onOpenQuickAdd={() => openQuickAdd('expense')} />}
                />
                <Route path="/settings" element={<SettingsPage />} />
                {!demoMode && (
                  <Route path="/owner/data" element={<DatabaseInspectorPage />} />
                )}
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Suspense>
          </ErrorBoundary>
        </div>
      </main>

      <QuickAddModal
        open={quickAddOpen}
        onClose={() => setQuickAddOpen(false)}
        initialMode={quickAddMode}
      />
      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </div>
  );
}

export function App() {
  const demoMode = import.meta.env.VITE_DEMO_MODE === 'true';
  const Router = demoMode ? HashRouter : BrowserRouter;

  return (
    <ToastProvider>
      <div style={demoMode ? DEMO_BAR_STYLE : undefined}>
        {DemoTopBar && (
          <Suspense fallback={<div className="h-10 border-b border-demo-bar-border bg-demo-bar-bg" />}>
            <DemoTopBar />
          </Suspense>
        )}
        <Router>
          <AuthRequiredGate>
            <AppShell />
          </AuthRequiredGate>
        </Router>
      </div>
    </ToastProvider>
  );
}
