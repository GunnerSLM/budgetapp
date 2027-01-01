# BudgetApp Refinements & Improvement Plan

Actionable backlog of bugs, security/reliability hardening, UX/accessibility improvements, performance optimizations, and test coverage gaps identified across `shared/`, `server/`, and `client/`.

---

## 1. High-Priority Bugs & Data Integrity

### Backend & Shared

- [x] **Include archived categories in historical Monthly Budgets & Overview totals**
  - **Files:** `server/src/services/budgetService.ts:92-97, 155-237`
  - **Issue:** `computeMonthlyBudget` filters out `categories.isArchived = true` before summing `totalSpentCents` and `totalIncomeCents`, whereas `trendsService.ts:39` includes all categories. Archiving a category silently drops its historical spend from Overview/Budget and causes Overview vs. Trends totals to disagree.
  - **Fix:** Include archived categories in total calculations (and optionally show archived categories with non-zero activity in historical months under a collapsed "Archived" section).

- [x] **Prevent orphaned half-transfers when deleting an account**
  - **Files:** `server/src/routes/accounts.ts:101-110`, `server/src/db/schema.ts:86-97`
  - **Issue:** `transactions.accountId` uses `ON DELETE CASCADE` while `transferPeerId` uses `ON DELETE SET NULL`. Deleting an account deletes one leg of a transfer and leaves the surviving peer with `isTransfer = true, transferPeerId = null`.
  - **Fix:** Before deleting an account (inside a transaction), either delete paired transfer peers or convert surviving peers to normal transactions (`isTransfer = false, transferPeerId = null`)—or block deletion when active transfers exist and guide the user to archive the account instead.

- [x] **Handle `transaction_splits` foreign-key restrictions gracefully on category/group delete**
  - **Files:** `server/src/db/schema.ts:121-123`, `server/src/routes/categories.ts:89-96, 150-157`
  - **Issue:** `transactionSplits.categoryId` has `ON DELETE RESTRICT`. Deleting a category or group referenced by splits throws an unhandled `SQLITE_CONSTRAINT_FOREIGNKEY` (HTTP 500).
  - **Fix:** Check for referencing splits (or catch the FK constraint error) and return `409 Conflict` with a clear message suggesting archiving or reassigning splits first.

- [x] **Enforce transfer invariants on `PATCH /api/transactions/:id`**
  - **Files:** `server/src/routes/transactions.ts:303-330`
  - **Issue:** Updating a transfer accepts `data.accountId` without verifying the account exists or ensuring `data.accountId !== peer.accountId`, allowing self-transfers or raw 500 FK errors.
  - **Fix:** Validate `accountId` existence and reject updates where `data.accountId === peer.accountId` with `400 Bad Request`.

- [x] **Support `+` signs, accounting parentheses, and multi-currency symbols in `parseCurrencyToCents`**
  - **Files:** `shared/src/money.ts:24-32`, `server/src/services/importService.ts:189, 268-272`
  - **Issue:** Only strips `[$,\s]` and rejects `+100.00` (valid in OFX `<TRNAMT>`), `(45.99)` (bank CSV debits), and `€`/`£` symbols (supported in Settings). European decimal commas (`45,50`) are silently stripped to `4550`.
  - **Fix:** Support optional leading `+`, parenthesized negatives `(123.45)`, common currency symbols (`$`, `€`, `£`), and locale-aware or unambiguous decimal separator handling.

- [x] **Fix recurring auto-matching and import `nextDueDate` advancement**
  - **Files:** `server/src/services/recurringService.ts:34-67`, `server/src/services/importService.ts:431-443`
  - **Issues:**
    1. `findMatchingRecurringItem` accepts `candidate.accountId` but never checks `item.accountId === candidate.accountId`.
    2. Line 61 uses `diffDays <= 10 || amountRatio <= 0.15` (`OR`), causing historical multi-month imports to match bills months away from `nextDueDate`.
    3. `commitImport` checks `row.date >= rec.nextDueDate.slice(0, 7) + '-01'`, which advances `weekly`/`biweekly` items prematurely and behaves non-deterministically on reverse-chronological CSVs.
  - **Fix:** Enforce account match (when set on the recurring item), require date proximity (`&&` rather than `||`), and advance `nextDueDate` in chronological order only when `row.date` falls within the current due window.

- [x] **Validate real calendar dates in Zod schemas and CSV date parsing**
  - **Files:** `shared/src/schemas.ts:3-9`, `server/src/services/importService.ts:85-122`
  - **Issue:** `isoDateSchema` and `yearMonthSchema` only check digit counts (`2026-02-31` and `2026-13` pass). Under `'auto'`, `parseFlexibleDate` parses `31/12/2026` as `2026-31-12`.
  - **Fix:** Add calendar-validity refinements to `isoDateSchema`/`yearMonthSchema` and detect `DD/MM/YYYY` when the first component exceeds 12 (or infer format across the CSV sample).

- [x] **Fix CSV/OFX deduplication edge cases**
  - **Files:** `server/src/services/importService.ts:311-359`
  - **Issues:**
    1. Deduplication hashes raw `item.payee` before rules rename it, missing matches against manually entered clean payees.
    2. `seenInBatch` only tracks `hash`, not `externalId` (FITID).
    3. Identical legitimate same-day purchases in one CSV are flagged as duplicates.
  - **Fix:** Check both raw and normalized hashes, deduplicate batch `externalId`s, and incorporate an occurrence index for identical same-day rows within a single file.

- [x] **Handle empty `PATCH` payloads, malformed JSON, and invalid FKs cleanly**
  - **Files:** `server/src/routes/settings.ts`, `accounts.ts`, `categories.ts`, `recurring.ts`, `transactions.ts`, `rules.ts`, `imports.ts`
  - **Issue:** Sending `{}` to `PATCH` routes throws Drizzle's `No values to set` (500); unguarded `await c.req.json()` throws 500 on malformed JSON; invalid FK IDs (`accountId`, `categoryId`, `groupId`, `assignCategoryId`) throw raw SQLite 500s.
  - **Fix:** Add a shared JSON-body parsing helper (or adopt `@hono/zod-validator`, already in `server/package.json`), short-circuit empty `PATCH` updates, and validate referenced IDs before insert/update (returning `400`/`404`).

- [x] **Default `rolloverStartMonth` when enabling rollover**
  - **Files:** `server/src/routes/categories.ts:110-126, 131-148`, `server/src/services/budgetService.ts:164-169`
  - **Issue:** Setting `rolloverEnabled: true` without `rolloverStartMonth` leaves it `null`, silently disabling carryover.
  - **Fix:** Default `rolloverStartMonth` to `currentYearMonth()` whenever `rolloverEnabled` is set to `true` and no start month is provided.

### Frontend

- [x] **Prevent background refetches from wiping open modal forms**
  - **Files:** `client/src/components/QuickAddModal.tsx:59-75`, `ImportModal.tsx:69-80`, `CategoryModal.tsx:51-69`, `RecurringModal.tsx:43-68`
  - **Issue:** Reset `useEffect` hooks depend on query-backed arrays (`accounts`, `groups`) with inline `[]` defaults, wiping in-progress input (and resetting `ImportModal` back to Step 1) whenever React Query refetches.
  - **Fix:** Initialize form state only when `open` transitions `false -> true` (or mount/key the inner form component per open session), and backfill default IDs only if currently empty.

- [x] **Render query error states and handle mutation failures**
  - **Files:** `client/src/pages/OverviewPage.tsx:27,80`, `TrendsPage.tsx:49,144`, `BudgetPage.tsx:26,58-67`, `AccountsPage.tsx:38,81,95`, `TransactionsPage.tsx:39`, `SettingsPage.tsx:46-52,71-79`, `RuleModal.tsx:87-91`, `RecurringModal.tsx:106-110`
  - **Issue:** Pages ignore `isError`/`error`, leaving `OverviewPage` and `TrendsPage` stuck on `"Loading..."` forever on API failure. Several `mutateAsync` and `.mutate` calls lack error handling or user feedback.
  - **Fix:** Add a reusable error/retry state component for queries and surface mutation errors via inline banners or a toast notification system.

- [x] **Fix `QuickAddModal` transfer account collision & mode-switch category cleanup**
  - **Files:** `client/src/components/QuickAddModal.tsx:184-188, 229-259`, `client/src/components/TransactionDrawer.tsx:204-222`
  - **Issues:**
    1. Changing `From Account` to match `To Account` leaves `toAccountId` equal to `accountId` in state.
    2. Switching Expense/Income does not clear `categoryId` in `TransactionDrawer` or `splits[*].categoryId` in either component.
  - **Fix:** Auto-reselect a different `toAccountId` when `accountId` collides with it; clear `categoryId` and `splits[*].categoryId` when toggling expense/income.

- [x] **Reject negative values in split rows**
  - **Files:** `client/src/components/QuickAddModal.tsx:82-89, 121-134`, `client/src/components/TransactionDrawer.tsx:91-97, 126-138`
  - **Issue:** Typing `-10` in an expense split row contributes `0` to `splitSumAbsCents` but sends `+1000` (inverted sign) to the API.
  - **Fix:** Validate that every split amount is strictly `> 0` before submission and show an inline validation error otherwise.

- [x] **Minor client state & cache fixes**
  - **Files:** `client/src/hooks/useApi.ts:52-58`, `client/src/pages/AccountsPage.tsx:188`, `client/src/pages/TransactionsPage.tsx:52-63,217`, `client/src/App.tsx:62-67,85-104`, `client/src/components/ImportModal.tsx:100-107,163-179`
  - **Fixes:**
    - Invalidate `['overview']` in `useCreateAccount`.
    - Check active (non-archived) account count before enabling the `Transfer` button on `AccountsPage`.
    - Group transactions into a `Map<string, Transaction[]>` instead of merging only adjacent rows.
    - Roll back optimistic `.dark` toggle in `App.tsx` if `updateSettings` fails.
    - Add a `*` catch-all fallback route (e.g., `<Navigate to="/" replace />`) and a React Error Boundary in `App.tsx`.
    - Reset file input `value` after selection in `ImportModal`, wrap `file.text()` in `try/catch`, and only save the import profile after preview succeeds (or reuse existing profile ID on retry).

---

## 2. Security & Backend Reliability

- [x] **Restrict CORS to explicit local origins**
  - **Files:** `server/src/app.ts:17`
  - **Issue:** `app.use('/api/*', cors())` allows any origin in the user's browser to read or modify financial data on `localhost:3001`.
  - **Fix:** Restrict `origin` to explicit allowed origins (e.g., `http://localhost:5173`, `http://127.0.0.1:5173`, configurable via `CORS_ORIGIN` env var).

- [x] **Add request body size limits on import endpoints**
  - **Files:** `server/src/routes/imports.ts:57-87`, `shared/src/schemas.ts:480-486, 525-529`
  - **Fix:** Apply Hono's `bodyLimit` middleware (e.g., 5–10 MB) and add `.max()` bounds to `content` and `rows` schemas.

- [x] **Validate regex rules and guard against ReDoS**
  - **Files:** `server/src/services/ruleEngine.ts:22-27`, `shared/src/schemas.ts:375-387`
  - **Issue:** Invalid regex patterns silently never match, and unsafe patterns can freeze the Node event loop; `new RegExp` is also recompiled per transaction × rule.
  - **Fix:** Validate regex syntax (and optionally use `re2` or safe-regex checks) on create/update, and precompile rule regexes once per batch outside the inner loop.

- [x] **Sanitize 500 error responses**
  - **Files:** `server/src/app.ts:19-22`
  - **Fix:** Log full errors server-side and return a generic `{ error: 'Internal server error' }` message for unexpected 500s instead of exposing raw SQLite/internal `err.message`.

- [x] **Set SQLite `busy_timeout` pragma**
  - **Files:** `server/src/db/index.ts:23-26`
  - **Fix:** Add `sqlite.pragma('busy_timeout = 5000');` alongside WAL mode so concurrent access doesn't fail immediately with `SQLITE_BUSY`.

- [x] **Clamp `limit` pagination param and escape SQL `LIKE` wildcards**
  - **Files:** `server/src/routes/transactions.ts:96, 131-139`
  - **Fix:** Clamp `limit` with `Math.max(1, Math.min(..., 500))` (prevents `limit=-1` returning unlimited rows) and escape `%`, `_`, and `\` in `LIKE` search patterns with `ESCAPE '\'`.

- [x] **Validate `currencyCode` and `locale` against `Intl.NumberFormat`**
  - **Files:** `shared/src/schemas.ts:16-17, 22-26`, `shared/src/money.ts:8-13`
  - **Fix:** Validate ISO 4217 currency codes and BCP 47 locales in Zod (and add a safe fallback in `formatCents`) so bad settings cannot crash formatting with `RangeError`.

---

## 3. UX & Accessibility

- [x] **Make overlays accessible (`Modal`, `Drawer`, `ImportModal`, mobile `Sidebar`)**
  - **Files:** `client/src/components/ui.tsx:136-226`, `client/src/components/ImportModal.tsx:216-223`, `client/src/components/Sidebar.tsx:178-202`, `client/src/components/TransactionDrawer.tsx:416-422`, `client/src/App.tsx:50-56`
  - **Fixes:**
    - Add `role="dialog"`, `aria-modal="true"`, `aria-labelledby`, focus trapping, focus restoration on close, and body scroll lock.
    - Fix nested `Escape` handling (only close the topmost overlay so `Escape` in `RuleModal` doesn't also close `TransactionDrawer` and discard edits).
    - Add `data-overlay-open="true"` to `ImportModal` and mobile `Sidebar` so the global `n` shortcut doesn't fire over them.

- [x] **Standardize destructive action confirmations**
  - **Files:** `client/src/components/TransactionDrawer.tsx:171-178`, `RuleModal.tsx:87-91`, `RecurringModal.tsx:106-110`, `SettingsPage.tsx:478`, `AccountsPage.tsx:88`, `CategoryModal.tsx:116`, `CategoryGroupModal.tsx:58`
  - **Fix:** Replace single-click immediate deletes (especially paired transfers) and native `window.confirm` dialogs with a shared in-app confirmation modal (or undo toast).

- [x] **Expose `clearMonthlyBudgetOverride` in the Budget UI**
  - **Files:** `client/src/pages/BudgetPage.tsx:281-283`, `client/src/hooks/useApi.ts`, `client/src/lib/api.ts:117-120`
  - **Fix:** Add a `useClearMonthlyBudgetOverride` hook and a reset button next to the `"Custom limit"` badge so users can revert a month's override back to the default limit.

- [x] **Sync filters, month, and Settings tab with URL search params**
  - **Files:** `client/src/pages/OverviewPage.tsx:26,141,156,216`, `BudgetPage.tsx:25`, `TransactionsPage.tsx:27-32`, `TrendsPage.tsx:48`, `SettingsPage.tsx:41`
  - **Fix:** Use `useSearchParams` so refreshes preserve state and contextual links (`"Review in Transactions →"`, `"Manage recurring"`, `"Full budget"`) deep-link with the right month, filter, or tab pre-selected.

- [x] **Add missing ARIA labels, roles, and label associations**
  - **Files:** `SettingsPage.tsx:91-111,145-154,198-208,304-313,395-404`, `TransactionDrawer.tsx:278,290,351-358`, `QuickAddModal.tsx:301,313`, `RuleModal.tsx:105-125`, `ImportModal.tsx:312-406,490-499,525-544`, `TransactionsPage.tsx:143-170`, `TrendsPage.tsx:127-140`, `BudgetProgressBar.tsx:20-26`
  - **Fixes:** Add `aria-label` to icon-only buttons and table controls; connect `<Label htmlFor>` to `<Select id>`; add `role="tablist"`/`role="tab"`/`aria-selected` on Settings tabs, `aria-pressed` on toggle buttons, and `role="progressbar"` + `aria-value*` on `BudgetProgressBar`.

- [x] **Visual & interaction polish**
  - **Fixes:**
    - Cache theme in `localStorage` and apply `.dark` synchronously in `client/index.html` to eliminate dark-mode FOUC (`App.tsx:19-34`).
    - Fix undefined `xs:inline` Tailwind class in `client/src/components/Sidebar.tsx:172`.
    - Track per-row pending ID for recurring `"Log"` buttons (`OverviewPage.tsx:191`, `SettingsPage.tsx:389`) instead of disabling all rows globally.
    - Guard donut chart center label against overflow and replace static `id="catTrendFill"` with `useId()` (`TrendsPage.tsx:371,411-416,516`).
    - Replace plain `"Loading..."` strings with skeleton loaders; unify fallback category color constants; use Tailwind theme classes instead of inline `var(--accent-*)` styles in `TrendsPage.tsx:241-255`; adjust `TransactionsPage.tsx:101` filter grid breakpoint for tablets.

---

## 4. Performance & Architecture

- [x] **Code-split routes & charts to reduce the 1 MB client bundle**
  - **Files:** `client/src/App.tsx`, `client/vite.config.ts`
  - **Issue:** `npm run build` produces a single `1,003 kB` (`282 kB` gzip) JS chunk because all pages and Recharts are eagerly imported.
  - **Fix:** Use `React.lazy` + `<Suspense>` for page routes (especially `TrendsPage` with Recharts) and configure Vite `manualChunks` for vendor/chart libraries.

- [x] **Debounce search and paginate/virtualize `TransactionsPage`**
  - **Files:** `client/src/pages/TransactionsPage.tsx:39-46, 104-109, 215-279`, `client/src/lib/api.ts:131-143`
  - **Issue:** Every keystroke fires a new `GET /api/transactions` request, and all matching rows render at once in the DOM.
  - **Fix:** Debounce search input (200–300 ms) and add pagination ("Load more" / `useInfiniteQuery` using the existing `offset`/`limit` API).

- [x] **Add missing SQLite indexes**
  - **Files:** `server/src/db/schema.ts` (+ new Drizzle migration)
  - **Indexes to add:**
    - `transactions.categoryId`
    - `transactionSplits.categoryId`
    - `transactions.transferPeerId`
    - `transactions.recurringItemId`
    - `categories.groupId`
    - `monthlyBudgets.month`

- [x] **Eliminate redundant full-table scans on backend routes**
  - **Files:** `server/src/routes/accounts.ts:78,97`, `server/src/routes/transactions.ts:20-24`, `server/src/services/importService.ts:299-319`, `server/src/services/budgetService.ts:123-144`, `server/src/services/trendsService.ts:97-126`
  - **Fixes:**
    - Query single-account balance on `POST`/`PATCH /api/accounts` instead of aggregating all accounts.
    - Scope `previewImport` deduplication query to the imported date range (or query by `importHash`/`externalId`) instead of hashing every historical transaction for the account in JS.
    - Aggregate uncategorized transactions in SQL (`SUM(CASE WHEN ...)`) instead of fetching row-by-row into JS.

- [x] **Refactor duplicated code & oversized components**
  - **Backend:** Extract shared `loadCategoryMonthNetAmounts` and uncategorized-transaction predicate (currently duplicated across `budgetService.ts`, `trendsService.ts`, `transactions.ts`, `reports.ts`, `ruleEngine.ts`).
  - **Frontend:**
    - Extract shared `<SplitEditor>` component/hook used by both `QuickAddModal.tsx` and `TransactionDrawer.tsx`.
    - Extract shared `<CategorySelect>` (`<optgroup>` renderer) used across 6 components.
    - Support a `maxWidth` prop on `<Modal>` so `ImportModal.tsx` (616 lines) reuses it, and split `ImportModal`, `TrendsPage` (575 lines), and `SettingsPage` (522 lines) into smaller subcomponents.
    - Remove redundant `useEffect` and unstable `?? []` fallback in `TrendsPage.tsx:57-82`.

---

## 5. Test Coverage & Build Polish

- [x] **Expand server & shared unit/integration tests**
  - `server/src/services/trendsService.ts` & `GET /api/reports/trends` (currently 0 tests)
  - `shared/src/money.ts` (`parseCurrencyToCents`, `formatCents`, `addMonths`, `listMonthsInclusive`)
  - `server/src/services/ruleEngine.ts` (`exact`, `starts_with`, `regex`, `notes`, priority ordering)
  - `server/src/services/recurringService.ts` (month-end/leap-year clamping, all frequencies, multi-month import matching)
  - `server/src/services/importService.ts` (`inflow`/`outflow`, `invertSign`, `skipRows`, `DD/MM/YYYY`, quoted CSV fields, OFX `+` amounts)
  - Route edge cases: `accounts` delete with transfer peers, `categories` delete with splits, archived category budget impact, `PATCH /api/transactions/:id` splits, empty `PATCH` / malformed JSON / invalid FK handling.

- [ ] **Add frontend component tests**
  - Add Vitest + Testing Library tests for critical flows (`QuickAddModal` transfers & splits, `TransactionDrawer` edits, `ImportModal` wizard, `BudgetPage` inline editing).

- [x] **Emit build artifacts for `@budgetapp/shared` and `@budgetapp/server` if deploying to production**
  - **Files:** `package.json`, `shared/package.json`, `shared/tsconfig.json`, `server/package.json`, `server/tsconfig.build.json`, `server/src/app.ts`
  - **Done:** `@budgetapp/shared` emits JS + `.d.ts` to `shared/dist/`, `@budgetapp/server` emits JS to `server/dist/`, Hono serves `client/dist/` with SPA fallback for non-`/api/*` routes, and root `npm start` runs the compiled Node server.

---

## 6. UI/UX Upgrade Roadmap

Prioritized UI/UX upgrades scoped desktop-first with mobile parity (touch gestures deferred). All backend additions must keep `client/src/demo/handlers/` in sync for Demo Mode.

### Wave 1 — Daily Workflow Speed & Cross-Navigation

- [ ] **Inline quick-categorization on `/transactions`**
  - **Behavior:** Clicking an `Uncategorized` or category pill on a single-category transaction row opens an inline category picker popover filtered to the row's sign (expense categories for outflows, income categories for inflows).
  - **Invariants:** **Transfers** are non-categorizable (no picker). Clicking a **Category Split** badge opens `TransactionDrawer` so splits are never silently flattened.

- [ ] **Bulk selection & bulk actions on `/transactions`**
  - **Selection:** Scoped to currently loaded rows ("Select all N loaded"). On desktop, checkboxes appear on rows; on `< sm` mobile, checkboxes are tucked behind a `"Select"` mode toggle to keep narrow rows uncluttered.
  - **Actions:** Sticky bulk action bar supporting `Categorize`, `Change Account`, and `Delete`.
    - **Bulk Categorize:** Automatically skips **Transfers** and **Category Splits** (reporting skipped counts in a toast). Disabled with an inline hint (*"Select only expenses or only income to bulk-categorize"*) when categorizable rows contain mixed expense + income signs.
    - **Bulk Change Account:** Automatically skips **Transfers** (preventing self-transfer collisions) and reports skipped counts.
    - **Bulk Delete:** Opens `ConfirmDialog` explicitly stating how many paired **Transfer** peers will also be deleted.
  - **API & Demo Mode:** Add atomic bulk mutation endpoint(s) in `server/src/routes/transactions.ts` + `ledgerService.ts` (and matching schemas in `shared/src/schemas.ts` and handlers in `client/src/demo/handlers/`).

- [ ] **Filtered Cashflow summary strip & full-filter CSV export**
  - **Summary strip:** Display `Inflow · Outflow · Net` above the Transactions list using server-computed totals across *all* rows matching the active filters (not just loaded pages). Strictly **Cashflow**-aligned: exclude **Transfers** by default; when the `Transfers` filter is active, show a neutral count + total transfer volume instead.
  - **Export CSV:** Export all rows matching the active filters (up to a safe cap) rather than only the currently loaded infinite-scroll pages.
  - **API & Demo Mode:** Return filtered summary totals from `GET /api/transactions` (or a dedicated summary/export endpoint) and mirror in Demo Mode.

- [ ] **Quick-Add speed: Payee autocomplete & "Save & Add Another"**
  - **Payee autocomplete:** Suggest the **Member**'s recent distinct payees as they type in `QuickAddModal`. Selecting a suggestion auto-fills Category *only if currently empty/untouched* (using that payee's most recent non-split, non-transfer transaction).
  - **Save & Add Another:** Add a secondary submit action that keeps `Date`, `Account`, and `Mode` (Expense/Income/Transfer) sticky while clearing `Amount`, `Payee`, `Category`, `Splits`, and `Notes`.
  - **API & Demo Mode:** Add a lightweight payee-suggestions endpoint (or query) scoped to `MemberWorkspace` and mirror in Demo Mode.

- [ ] **Consistent action feedback toasts**
  - Surface concise success toasts via `ToastProvider` on transaction create, update, bulk-edit, and delete (currently silent). Keep `ConfirmDialog` for destructive deletes (no soft-delete Undo).

- [ ] **Clickable cross-navigation drilldowns**
  - Make **Account** cards on `/accounts` link to `/transactions?accountId=...`.
  - Make **Budget** category rows on `/budget` and **Budget Snapshot** rows on `/` link to `/transactions?categoryId=...&month=...`.
  - Ensure inline limit inputs and action buttons stop click propagation so row navigation never collides with editing.

- [ ] **Sidebar Member/Owner orientation & expanded keyboard shortcuts**
  - **Sidebar:** Replace the outdated `"Local personal ledger"` subtitle with the signed-in **Member**'s display name, and add a subtle **Owner** link to `/owner/data` when `role === 'owner'` (hidden in Demo Mode).
  - **Shortcuts:** Add `/` (focus search on `/transactions`), `[` / `]` (previous/next month on `/` and `/budget`), and `?` (shortcuts help modal), all guarded by `data-overlay-open` and editable-element checks.

- [ ] **Mobile layout parity polish**
  - On `< sm` `/transactions`, keep the Search input visible and collapse secondary filters (`Account`, `Category`, `Month`, pills) behind a `Filters (N)` toggle.
  - On `< md`, hide redundant page-header `+ Add Transaction` buttons (the bottom tab bar already provides the center `+` FAB).

### Parked — Wave 2 (Visual & Control Polish)

- [ ] Searchable category combobox (with color dots) replacing native `<select>` across forms and filters; consistent month picker control.
- [ ] Expose `Category.icon` and drag-and-drop / button reordering (`sortOrder`) for **Category Groups** and categories.
- [ ] Add `Show archived categories` toggle and unarchive flow in `Settings → Categories`.
- [ ] Guided 3-step first-run onboarding checklist for new **Members** (add **Account** → review starter budget → import or log a transaction).
- [ ] Richer **Owner** visibility in `Settings → Household` (last backup timestamp, per-**Member** account/transaction counts).

### Parked — Wave 3 (Insights, Charts & Mobile Gestures)

- [ ] Day-of-month burn-rate pacing tick on `BudgetProgressBar` for the current month.
- [ ] Clickable chart drilldowns in `TrendsPage` (click a month bar or category point → filtered Transactions).
- [ ] Additional Trends ranges (`3M`, `YTD`), **Net Balance** over time chart, and **Budget vs. Actual** historical comparison.
- [ ] Overdue / due-soon / logged status badges and quick `+ Add recurring` CTA on Overview's Upcoming Bills card.
- [ ] Mobile touch gestures (swipe-to-dismiss bottom sheets, swipe actions on transaction rows).
