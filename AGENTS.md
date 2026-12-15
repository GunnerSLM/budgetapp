# AGENTS.md — BudgetApp Developer Handoff

Concise engineering guide for continuing development on **BudgetApp**, a local-first, single-user personal budgeting web app backed by SQLite.

For product specs and design rationale see [DESIGN.md](./DESIGN.md). For completed hardening work and remaining backlog items see [REFINEMENTS.md](./REFINEMENTS.md).

---

## 1. Current State

- All 4 phases in `DESIGN.md` are implemented and working end-to-end.
- Almost all items in `REFINEMENTS.md` are completed (`[x]`).
- **Verification baseline**:
  - `npm test` — 6 Vitest suites, 32 tests passing (`server/src/__tests__/`).
  - `npm run build` — Typechecks `shared` & `server`, builds production `client` bundle with route/vendor code-splitting.
- **Open items from `REFINEMENTS.md`**:
  1. Add frontend component tests (Vitest + Testing Library) for critical flows (`QuickAddModal`, `TransactionDrawer`, `ImportModal`, `BudgetPage`).
  2. Emit JS build artifacts for `@budgetapp/shared` and `@budgetapp/server` if deploying to production (currently their `build` scripts only run `tsc --noEmit`).

---

## 2. Commands & Runtime Environment

Run from the repository root (npm workspaces: `shared`, `server`, `client`):

| Command | Purpose |
|---|---|
| `npm run dev` | Starts Hono API (`:3001`, `tsx watch`) and Vite client (`:5173`) concurrently |
| `npm test` | Runs server/shared Vitest suite (`npm run test -w @budgetapp/server`) |
| `npm run build` | Typechecks `shared` & `server`, builds `client` (`tsc -b && vite build`) |
| `npm run db:generate` | Generates a new Drizzle SQL migration in `server/drizzle/` after editing `schema.ts` |
| `npm run db:seed` | Manually runs `server/src/db/seed.ts` (also runs automatically on server startup) |

### Environment Variables (Server)
- `PORT` — API port (default `3001`). Vite proxies `/api` to `http://localhost:3001`.
- `DATABASE_PATH` — SQLite file path (default `data/budget.db`; tests pass `':memory:'`).
- `CORS_ORIGIN` — Comma-separated allowed origins (default `http://localhost:5173,http://127.0.0.1:5173`).

---

## 3. Repository & Workspace Architecture

```text
budgetapp/
├── shared/src/          # @budgetapp/shared — Zod schemas, TS types, money/date helpers
│   ├── index.ts         # Barrel export (exports raw .ts directly; no compile step needed in dev)
│   ├── money.ts         # formatCents, parseCurrencyToCents, date/month helpers
│   └── schemas.ts       # Request/response Zod schemas + calendar date, currency, locale & safe-regex validators
├── server/
│   ├── drizzle/         # Generated SQL migrations (auto-applied on startup by createDatabase)
│   └── src/
│       ├── index.ts     # Server bootstrap + graceful SIGINT/SIGTERM shutdown
│       ├── app.ts       # createApp(db) Hono factory (CORS, sanitized error handler, route mounts)
│       ├── lib/http.ts  # parseJsonBody(c, schema) and hasPatchValues(obj)
│       ├── db/
│       │   ├── index.ts # createDatabase(dbPath) — WAL, busy_timeout=5000, foreign_keys=ON, migrate()
│       │   ├── schema.ts# Drizzle SQLite tables & indexes
│       │   └── seed.ts  # Idempotent default settings + starter category groups/categories
│       ├── routes/      # Thin Hono route factories: accounts, budgets, categories, imports,
│       │                # recurring, reports, rules, settings, transactions
│       ├── services/    # Core logic: budgetService, importService, recurringService,
│       │                # ruleEngine, transactionQueries, trendsService
│       └── __tests__/   # Vitest unit & HTTP integration tests using :memory: SQLite
├── client/src/
│   ├── App.tsx          # Router, lazy pages, ErrorBoundary, ToastProvider, theme sync, 'n' shortcut
│   ├── index.css        # Tailwind CSS v4 @theme tokens + light/dark CSS custom properties
│   ├── lib/api.ts       # Typed fetch wrapper for all /api/* endpoints
│   ├── hooks/useApi.ts  # TanStack Query hooks & centralized cache invalidation
│   ├── pages/           # OverviewPage, BudgetPage, TransactionsPage, AccountsPage, TrendsPage, SettingsPage
│   └── components/      # ui.tsx primitives, modals, TransactionDrawer, SplitEditor, CategorySelect, etc.
└── data/                # Git-ignored local SQLite database (budget.db + -wal/-shm)
```

### Important Module & Tooling Notes
- All packages use `"type": "module"`. In `server/src/`, relative imports use `.js` extensions (e.g., `./db/index.js`).
- `@budgetapp/shared` points `"main"` and `"exports"` directly to `./src/index.ts`; both `tsx` (server) and Vite (client) consume it directly.
- Note on `DESIGN.md` drift: `DESIGN.md` mentions PapaParse for CSV imports, but the actual implementation in `server/src/services/importService.ts` is a custom zero-dependency RFC-4180 CSV parser (`parseCsvMatrix`) plus a custom OFX/QFX parser.

---

## 4. Non-Negotiable Domain & Financial Invariants

Always preserve these rules when adding features or fixing bugs:

1. **Integer cents & sign conventions** (`shared/src/money.ts`):
   - Expenses/outflows are **negative** integers (e.g., `-4599` = `-$45.99`).
   - Income/inflows are **positive** integers.
   - Budget limits (`defaultMonthlyLimitCents`, `monthlyBudgets.limitCents`) are **non-negative** integers.
   - `parseCurrencyToCents` handles `+`/`-`, accounting parentheses `(45.99)`, currency symbols (`$`, `€`, `£`, `¥`, `₹`), and US/European decimal separators.

2. **Account balances**:
   - Computed dynamically: `openingBalanceCents + SUM(transactions.amountCents)`. Never store a cached balance column.

3. **Transfers**:
   - Stored as two linked `transactions` rows with `isTransfer = true`, `categoryId = null`, opposite `amountCents`, and mutual `transferPeerId`.
   - Transfers are **excluded** from budgets, income totals, and trend charts.
   - Self-transfers (`accountId === peer.accountId`) are rejected with `400`.
   - Deleting a transfer deletes its peer. Deleting an account cleans up/converts transfer peers inside a DB transaction so orphaned half-transfers (`isTransfer = true, transferPeerId = null`) cannot occur.

4. **Split transactions**:
   - Stored in `transaction_splits` (`ON DELETE CASCADE` from `transactions`, `ON DELETE RESTRICT` from `categories`).
   - Invariant: When splits exist, `SUM(splits.amountCents) === transaction.amountCents` and parent `transactions.categoryId` is `NULL`.
   - Frontend split rows must validate every row amount is strictly `> 0` before applying the transaction's sign.
   - Deleting a category or group referenced by splits returns `409 Conflict` (suggesting archiving instead).

5. **Monthly budgets, rollovers & archived categories** (`server/src/services/budgetService.ts`, `transactionQueries.ts`):
   - Standard category: `available = limit - spent`.
   - Rollover category (`rolloverEnabled = true`): `carryover(M) = max(0, available(M - 1))` computed deterministically from `rolloverStartMonth`; `available(M) = carryover(M) + limit(M) - spent(M)`.
   - Enabling `rolloverEnabled: true` without `rolloverStartMonth` automatically defaults `rolloverStartMonth` to `currentYearMonth()`.
   - **Archived categories** are included in historical `totalSpentCents` / `totalIncomeCents` totals so Overview, Budget, and Trends always reconcile.
   - Always use the shared helpers on `MemberWorkspace` (`ws.loadCategoryMonthNetAmounts`, `ws.loadUncategorizedTotalsByMonth`) and `uncategorizedTransactionCondition` in `server/src/services/transactionQueries.ts` rather than duplicating SQL aggregations.

6. **CSV/OFX imports, rules & recurring items**:
   - `POST /api/imports/preview` is a dry-run (no DB writes); `POST /api/imports/commit` writes atomically in a SQLite transaction.
   - Deduplication checks both `externalId` (OFX `FITID`) and `importHash` (checking raw and rule-renamed payees + same-day occurrence index `#2`, `#3` so identical legitimate same-day purchases aren't falsely flagged).
   - Rules run in ascending `priority` order; regex rules are validated against ReDoS (`validateSafeRegex` in `shared/src/schemas.ts`) and precompiled once per batch (`compileRules`).
   - Recurring items are expected reminders (no phantom ledger rows). Auto-matching requires account match + date proximity (`&&`, not `||`), and `commitImport` advances `nextDueDate` chronologically.

---

## 5. Backend Conventions

- **Database**: `createDatabase()` enables `WAL`, `busy_timeout = 5000`, and `foreign_keys = ON`, then runs Drizzle migrations from `server/drizzle/`.
  - After changing `server/src/db/schema.ts`, run `npm run db:generate` and commit the generated SQL + meta snapshot.
- **Route factories & MemberWorkspace seam**: Auth middleware binds a `MemberWorkspace` (`c.get('workspace')`, `server/src/services/memberWorkspace.ts`) scoped to the authenticated Member. Member-scoped financial route modules export zero-arg `create<Domain>Routes()` and read/write exclusively through `c.get('workspace')` (never touching raw `db` or `memberId`). Household/Owner admin routes (`createMembersRoutes(db)`, `createAdminRoutes(db)`) take `db: AppDatabase`. All routes are mounted in `server/src/app.ts`.
- **Validation & error handling**:
  - Use `parseJsonBody(c, schema)` from `server/src/lib/http.ts` so malformed JSON returns `400` cleanly.
  - On `PATCH` routes, check `hasPatchValues(parsed.data)` before calling Drizzle `.set(...)` to avoid Drizzle's `No values to set` error on `{}`.
  - Validate referenced FK IDs (`accountId`, `categoryId`, `groupId`, etc.) explicitly before insert/update and return `400`/`404`/`409`.
  - Unexpected errors hit `app.onError`, which logs server-side and returns a sanitized `{ error: 'Internal server error' }` (`500`).
- **Security & limits**:
  - Import endpoints enforce Hono `bodyLimit` + Zod `.max()` bounds.
  - Transaction list clamps `limit` (`1..500`) and escapes `%`, `_`, `\` in `LIKE` search queries with `ESCAPE '\'`.
  - Calendar dates (`isoDateSchema`, `yearMonthSchema`) and `currencyCode`/`locale` (`Intl.NumberFormat`) are validated in `shared/src/schemas.ts`.

---

## 6. Frontend Conventions

- **Styling & Theme** (`client/src/index.css`, `client/index.html`):
  - Tailwind CSS v4 with semantic theme tokens: `bg-canvas`, `bg-surface`, `bg-surface-subtle`, `border-soft`, `text-ink`, `text-ink-muted`, `sage`, `amber`, `terracotta` (plus `-soft` variants). Prefer these classes over hardcoded hex values or inline `var(--...)`.
  - Apply `.tabular-nums` to all monetary figures.
  - Dark mode toggles `.dark` on `<html>` and caches preference in `localStorage` (`budgetapp-theme`) with an inline script in `client/index.html` to prevent FOUC.
- **Data Fetching & Cache Invalidation** (`client/src/lib/api.ts`, `client/src/hooks/useApi.ts`):
  - All API calls go through `api.*` in `lib/api.ts` and TanStack Query hooks in `hooks/useApi.ts`.
  - Any mutation affecting balances, budgets, or transactions must call `invalidateFinancialViews(qc)` (which invalidates `transactions`, `accounts`, `budget`, `overview`, `trends`, and `recurring`).
  - Surface query errors with the shared error/retry UI in `ui.tsx` and mutation feedback via `useToast()` (`ToastProvider.tsx`).
- **Modals, Drawers & Accessibility** (`client/src/components/ui.tsx`):
  - Reuse `<Modal>` (supports `maxWidth`), `<Drawer>`, and `<ConfirmDialog>` instead of `window.confirm` or custom backdrops.
  - Overlays manage `role="dialog"`, `aria-modal="true"`, focus trap/restoration, body scroll lock, stacked `Escape` handling (only topmost overlay closes), and `data-overlay-open="true"` (which suppresses the global `n` quick-add shortcut).
  - **Form reset rule**: Initialize modal/drawer form state only when `open` transitions `false -> true` (never reset on React Query array reference changes like `accounts`/`groups`, or background refetches will wipe user input).
- **Reusable Domain Components**:
  - Use `<CategorySelect>` (`client/src/components/CategorySelect.tsx`) for grouped category dropdowns.
  - Use `<SplitEditor>` (`client/src/components/SplitEditor.tsx`) for split transaction rows.
  - Sync page filters, active month, and Settings tabs with `useSearchParams` so deep links and reloads preserve state.
- **Performance**:
  - Keep pages lazy-loaded in `client/src/App.tsx` (especially `TrendsPage` which pulls in Recharts).
  - `TransactionsPage` uses debounced search + `useInfiniteQuery` pagination.

---

## 7. Testing Patterns

- Server tests live in `server/src/__tests__/` and run via Vitest (`npm test`).
- Standard pattern: create an isolated in-memory DB with `createDatabase(':memory:')`, optionally call `seedDatabase(db)`, mount `createApp(db)`, and call `app.request('/api/...')` directly—no network port binding required.
- Always clean up with `sqlite.close()` in `afterEach`/`afterAll`.
- Existing suites:
  - `financialMath.test.ts` — Money parsing/formatting, date/month math, rollovers, splits, transfers.
  - `budget.test.ts` — Monthly budgets, overrides, rollovers, archived categories.
  - `api.test.ts` — Core accounts, categories, transactions CRUD.
  - `phase3.test.ts` — CSV/OFX imports, rules, recurring items.
  - `hardening.test.ts` — Validation, FK constraints, CORS, ReDoS, transfer/account delete edge cases.
  - `comprehensive.test.ts` — Trends, rule engine variants, recurring cadences, CSV edge cases.

### Pre-Commit Checklist for Agents
1. If `server/src/db/schema.ts` changed, run `npm run db:generate` and verify migrations apply cleanly on `:memory:`.
2. Run `npm test` and ensure all tests pass.
3. Run `npm run build` and ensure typechecking and Vite production build succeed with zero errors.
4. Keep `REFINEMENTS.md` updated if completing or discovering backlog items.

---

## Agent skills

### Issue tracker

Issues and specs are tracked in GitHub Issues (`GunnerSLM/budgetapp`) via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five-role vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (`GLOSSARY.md` and `docs/adr/` at the repo root). See `docs/agents/domain.md`.
