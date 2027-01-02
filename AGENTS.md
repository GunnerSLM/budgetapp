# AGENTS.md — BudgetApp

Self-hosted SQLite budgeting app (`shared`, `server`, `client` npm workspaces) where an **Owner** runs one **Household** instance behind a reverse proxy and each **Member** tracks isolated financial **Accounts**, budgets, transactions, and trends.

## Reference Pointers

- **Domain language & architecture decisions**: [GLOSSARY.md](./GLOSSARY.md) and [docs/adr/](./docs/adr/) — read before naming symbols, error messages, or changing seams.
- **Coding & review standards**: [CODING_STANDARDS.md](./CODING_STANDARDS.md) — backend seam/error patterns, frontend conventions, and testing expectations (consult during review and UI/API work).
- **Product specs & backlog**: [DESIGN.md](./DESIGN.md) and [docs/REFINEMENTS.md](./docs/REFINEMENTS.md).
- **Verification**: `.githooks/pre-commit` and CI run the full `npm run check`; run targeted workspace tests during iteration and let `git commit` run `npm run check` once (or run `npm run check` directly when verifying without committing). `npm run check` already builds and verifies Demo Mode via `client/src/demo/buildDemo.test.ts`, so skip a separate `npm run build:demo` pass. After editing `server/src/db/schema.ts`, run `npm run db:generate` and commit the generated migration + snapshot in `server/drizzle/`.

## Non-Negotiable Domain & Financial Invariants

1. **Integer cents & signs** (`shared/src/money.ts`): expenses/outflows are negative integers, income/inflows are positive integers, and budget limits are non-negative integers.
2. **Dynamic Account balances**: always compute `openingBalanceCents + SUM(transactions.amountCents)`; never store a cached balance column.
3. **Transfers**: two linked `transactions` rows (`isTransfer = true`, `categoryId = null`, opposite `amountCents`, mutual `transferPeerId`). Excluded from budgets, income totals, and trends. Reject self-transfers (`400`); deleting a transfer or Account must clean up/convert peers inside a DB transaction so orphaned half-transfers cannot exist.
4. **Category Splits**: `SUM(splits.amountCents) === transaction.amountCents` with parent `categoryId = NULL`. Frontend split rows must validate every row amount is strictly `> 0` before applying sign. `transaction_splits.category_id` is `ON DELETE RESTRICT` (`409 Conflict` when deleting a referenced category/group; Member removal must delete `transactions` before `members` in a transaction).
5. **Budgets, rollovers & archived categories**: `available = limit - spent`; with `rolloverEnabled`, `carryover(M) = max(0, available(M - 1))` from `rolloverStartMonth` (defaults to `currentYearMonth()`). Include archived categories in historical totals so Overview, Budget, and Trends reconcile. Use `workspace.loadMonthlyCashflow(...)` (`MemberWorkspace` in `server/src/services/memberWorkspace.ts`) rather than duplicating SQL.
6. **Imports, rules & recurring**: `/api/imports/preview` is dry-run; `/api/imports/commit` writes atomically. Statement reading, deduplication, and rule/recurring matching live once in `shared/src/statementImport.ts` (and the modules it uses) for both the server and Demo Mode; never change the hashed text in `computeImportHash`, because stored `importHash` values depend on it. Deduplication checks `externalId` and `importHash` (raw + rule-renamed payees + same-day occurrence index). Regex rules require `validateSafeRegex` (`shared/src/schemas.ts`) and batch matching (`matchRuleCandidates`). Recurring items are reminders (no phantom ledger rows); auto-matching requires account match `&&` date proximity.

## Non-Obvious Tooling & Architecture Gotchas

- **ESM extensions**: all relative imports in `server/src/` require `.js` extensions (enforced by `server/src/__tests__/architecture.test.ts`).
- **Shared workspace**: `@budgetapp/shared` exports compiled `./dist/*` by default (`types`/`default`), reserving `./src/index.ts` for the `development` condition (`tsx --conditions=development`, Vite dev). Run root `npm test` (which builds `@budgetapp/shared` first) or `npm run build -w @budgetapp/shared` after editing `shared/src/` so standalone workspace tests and `tsc` consume fresh `./dist/` artifacts.
- **Git worktrees**: run `npm ci --prefer-offline --no-audit --no-fund` in new worktrees rather than symlinking `node_modules`, so `@budgetapp/shared` resolves to the worktree's own `shared/`.
- **Route seams**: Member-scoped route factories take no arguments and use `c.get('workspace')` (`MemberWorkspace`); Household Owner routes (`owner.ts`, `members.ts`) take `db: AppDatabase` and delegate to Household domain services (`memberService`, `databaseInspectorService`). Enforced by `architecture.test.ts`.
- **Client-only Demo Mode**: `npm run build:demo` (`VITE_DEMO_MODE=true`) emits to `client/dist-demo/` (separate from `client/dist/`) and routes `client/src/lib/api.ts` to `client/src/demo/handlers/`; keep demo handlers in sync when changing API routes or shared schemas, and load `client/src/demo/` only via `isDemoMode()`-gated dynamic imports.
- **Local live testing**: use `npm run dev` (`tsx watch` + Vite) so backend edits reload automatically; running `node dist/index.js` serves freshly rebuilt `client/dist/` files against a stale in-memory `server/dist/index.js` until restarted.
- **SQLite lifecycle**: `createDatabase()` enables `WAL`, `busy_timeout = 5000`, `foreign_keys = ON`, and auto-runs migrations. Tests use `createDatabase(':memory:')` (or temp dirs for WAL backups) and close `sqlite` in `afterEach`/`afterAll`.

## Agent Skills

- **Issue tracker**: GitHub Issues (`GunnerSLM/budgetapp`) via `gh` CLI — see [docs/agents/issue-tracker.md](./docs/agents/issue-tracker.md).
- **Triage labels**: five-role vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`) — see [docs/agents/triage-labels.md](./docs/agents/triage-labels.md).
- **Domain docs**: single-context layout (`GLOSSARY.md` + `docs/adr/`) — see [docs/agents/domain.md](./docs/agents/domain.md).
