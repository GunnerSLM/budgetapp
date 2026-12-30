import { useSearchParams } from 'react-router-dom';
import { isDemoMode } from '../lib/demoMode';
import { CategoriesTab } from './settings/CategoriesTab';
import { HouseholdTab } from './settings/HouseholdTab';
import { PreferencesTab } from './settings/PreferencesTab';
import { RecurringTab } from './settings/RecurringTab';
import { RulesTab } from './settings/RulesTab';

type SettingsTab = 'categories' | 'rules' | 'recurring' | 'preferences' | 'household';

const SETTINGS_TABS: readonly [SettingsTab, string][] = [
  ['categories', 'Categories'],
  ['rules', 'Rules'],
  ['recurring', 'Recurring'],
  ['preferences', 'Preferences & Imports'],
  ['household', 'Household'],
];

const DEMO_SETTINGS_TABS: readonly [SettingsTab, string][] = SETTINGS_TABS.filter(
  ([id]) => id !== 'household',
);

const VALID_TABS = new Set<string>(SETTINGS_TABS.map(([id]) => id));
const VALID_DEMO_TABS = new Set<string>(DEMO_SETTINGS_TABS.map(([id]) => id));

function resolveSettingsTab(tabParam: string | null, demoMode: boolean): SettingsTab {
  const valid = demoMode ? VALID_DEMO_TABS : VALID_TABS;
  return tabParam && valid.has(tabParam) ? (tabParam as SettingsTab) : 'categories';
}

export function SettingsPage() {
  const demoMode = isDemoMode();
  const visibleTabs = demoMode ? DEMO_SETTINGS_TABS : SETTINGS_TABS;
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = resolveSettingsTab(searchParams.get('tab'), demoMode);

  const setTab = (nextTab: SettingsTab) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('tab', nextTab);
      return next;
    });
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Settings</h1>
        <p className="text-sm text-ink-muted mt-0.5">
          {demoMode
            ? 'Manage categories, auto-categorization rules, recurring bills, and preferences.'
            : 'Manage categories, auto-categorization rules, recurring bills, household members, and preferences.'}
        </p>
      </div>

      <div
        role="tablist"
        aria-label="Settings sections"
        className="flex w-full max-w-full gap-1 overflow-x-auto rounded-2xl border border-border-soft bg-surface p-1 sm:inline-flex sm:w-auto sm:flex-wrap"
      >
        {visibleTabs.map(([id, label]) => (
          <button
            key={id}
            id={`settings-tab-${id}`}
            type="button"
            role="tab"
            aria-selected={tab === id}
            aria-controls={`settings-panel-${id}`}
            onClick={() => setTab(id)}
            className={`shrink-0 whitespace-nowrap rounded-xl px-4 py-2.5 min-h-[44px] sm:min-h-0 sm:py-2 text-xs font-semibold transition-colors cursor-pointer ${
              tab === id ? 'bg-surface-subtle text-ink' : 'text-ink-muted hover:text-ink'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div
        id={`settings-panel-${tab}`}
        role="tabpanel"
        aria-labelledby={`settings-tab-${tab}`}
      >
        {tab === 'categories' && <CategoriesTab />}
        {tab === 'rules' && <RulesTab />}
        {tab === 'recurring' && <RecurringTab />}
        {tab === 'preferences' && <PreferencesTab />}
        {!demoMode && tab === 'household' && <HouseholdTab />}
      </div>
    </div>
  );
}
