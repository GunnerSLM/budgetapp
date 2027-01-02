# Coding Standards

Judgement-call standards for BudgetApp code and reviews. Mechanical rules (ESM `.js` extensions, route-boundary Drizzle/schema import bans, client HTTP transport/overlay/confirm/download/hex-utility/static-demo-import/capture-`keydown` guardrails, server ↔ Demo Mode route parity, `Admin` vocabulary bans, `knip` unused-export/dead-code checks, TypeScript types, unit/integration tests) are enforced by `npm run check`, `server/src/__tests__/architecture.test.ts`, `client/src/architecture.test.ts`, and `client/src/demo/routeParity.test.ts` and are omitted here.

## Domain Vocabulary

- Use canonical terms from [GLOSSARY.md](./GLOSSARY.md) in API error messages, UI copy, symbols, and tests.
- Name new routes, files, hooks, and UI copy with canonical [GLOSSARY.md](./GLOSSARY.md) terms (`Owner`, `Member`, `Household`, `Account`, `Category Split`, `Account Split`) rather than extending legacy naming precedent.
- Reserve **Account** for financial accounts; never write "user account", "user", "tenant", or "admin" when referring to a **Member** or **Owner**.

## Backend

- **Thin HTTP adapters**: route modules validate inputs with `parseJsonBody(c, schema)` (`server/src/lib/http.ts`), delegate business logic to domain services (`MemberWorkspace`, `memberService`, or `databaseInspectorService`), and return/stream responses without per-route `try/catch` error-translation boilerplate.
- **Domain error mapping**: domain services throw the shared `DomainError` (`server/src/lib/domainError.ts`) with a `VALIDATION`, `NOT_FOUND`, or `CONFLICT` code, letting `app.onError` in `server/src/app.ts` translate it to `400`/`404`/`409` (`{ error: err.message }`) and handle unexpected failures with a logged, sanitized `500`.
- **Minimal public seams**: expose only what production callers need on service return types; do not leak internal details (such as temporary filesystem paths) solely for tests.
- **Safe Drizzle `PATCH` updates**: guard `.set(...)` with `hasPatchValues(data)` so empty `{}` payloads short-circuit as a `200` no-op returning the existing row instead of throwing Drizzle's `No values to set`.
- **Explicit FK & input validation**: validate referenced foreign-key IDs (`accountId`, `categoryId`, `groupId`, etc.) before insert/update (`400`/`404`/`409`). Enforce Hono `bodyLimit` + Zod `.max()` bounds on import endpoints, clamp pagination `limit` (`1..500`), and escape `%`, `_`, `\` in `LIKE` search patterns with `ESCAPE '\'`. Export numeric caps the UI also enforces or displays from `@budgetapp/shared` (e.g. `BULK_TRANSACTION_MAX_IDS`) instead of repeating literals. In new or changed mutations that assign a category, validate its `group.kind` against the transaction sign (`400`) in both the server and Demo Mode rather than relying on UI filtering alone.

## Frontend

- **Semantic theme tokens**: use Tailwind v4 semantic classes (`bg-canvas`, `bg-surface`, `bg-surface-subtle`, `border-soft`, `text-ink`, `text-ink-muted`, `sage`, `amber`, `terracotta`, and `-soft` variants) instead of hardcoded hex colors or inline `var(--...)`. Apply `.tabular-nums` to all monetary figures.
- **Data fetching & cache invalidation**: keep canonical `queryKeys` and centralized invalidation helpers (`invalidateFinancialViews`, `invalidateCategoryViews`, `invalidateBudgetViews`, `invalidateRecurringViews`) in `client/src/hooks/useApi.ts` so every financial mutation refreshes all affected views (Overview, Budget, Trends, Transactions). Surface query errors with `<QueryErrorState>` from `client/src/components/ui.tsx` and mutation feedback via `useToast()`.
- **Accessible overlays**: reuse `<Modal>`, `<Drawer>`, and `<ConfirmDialog>` from `client/src/components/ui.tsx` instead of `window.confirm` or custom backdrops (they manage focus trap, scroll lock, stacked `Escape`, and `data-overlay-open`). Dismiss nested popovers/listboxes with `usePopoverDismiss` or `useEscapeLayer` (`client/src/hooks/usePopoverDismiss.ts`) so `Escape` closes the topmost layer first.
- **Form reset rule**: initialize modal/drawer form state only when `open` transitions `false -> true`—never reset on React Query array reference changes (`accounts`, `groups`, etc.), or background refetches will wipe user input.
- **Reusable domain UI & URL state**: use `<CategorySelect>`, `<SplitEditor>`, and `<AccountSplitEditor>` for category pickers and splits; sync page filters, active month, and Settings tabs with `useSearchParams`; keep heavy pages (especially `TrendsPage`) lazy-loaded in `client/src/App.tsx`; have shared responsive components detect viewport breakpoints internally (with an optional override prop) rather than requiring every caller to pass `isCompact`.

## Testing

- **Test at the right seam**: test domain service invariants directly against SQLite (`createDatabase(':memory:')` or temp directories for WAL backups) without proxy-header HTTP boilerplate; use `app.request('/api/...')` tests for routing, auth, and HTTP status mapping.
- **Client tests**: client Vitest runs in a Node-only environment (no browser DOM). Extract interactive state and event logic into pure helper modules (`client/src/lib/*.ts`) for unit testing; test runtime scripts (e.g. `sw.js`) directly; and use `renderToStaticMarkup` (`react-dom/server`) in component tests to assert externally observable HTML/ARIA contracts (`inputMode`, semantic attributes, links)—not Tailwind CSS class lists or internal subcomponents. Keep component seams minimal: test state transitions through pure view-model modules and render presentational views with that view-model rather than adding test-only props (e.g. `initial*` overrides) to stateful components.
- **Cleanup**: always close `sqlite` and remove temporary directories in `afterEach`/`afterAll`.
