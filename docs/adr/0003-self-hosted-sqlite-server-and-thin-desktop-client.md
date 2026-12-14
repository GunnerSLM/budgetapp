# Self-hosted single-container SQLite server with Tauri v2 thin desktop wrapper

BudgetApp runs as a single self-hosted Docker container (compiled Node/Hono server serving both `/api/*` and the built React client, backed by a single SQLite database on a persistent volume) behind a reverse proxy. Desktop distribution is a lightweight **Tauri v2** thin client that stores the user's self-hosted server URL and renders the remote web app over HTTPS.

## Considered Options

- **Standalone local desktop app (bundling Node + SQLite)**: Rejected because multiple **Members** on different devices need a shared live server behind a reverse proxy, and a local SQLite file cannot be safely shared across machines.
- **Cloud-hosted Postgres + separate frontend CDN**: Rejected because SQLite in WAL mode easily handles a single **Household**'s traffic with zero database operations and preserves all existing Drizzle SQLite migrations and tests.
- **Electron thin wrapper**: Rejected in favor of Tauri v2's much smaller binary footprint (~10 MB vs ~150 MB) for a thin remote-URL wrapper.

## Consequences

- `@budgetapp/shared` and `@budgetapp/server` must emit production JavaScript build artifacts (not just `tsc --noEmit`).
- Live WAL SQLite backups must use SQLite's online backup API (exposed via an **Owner**-only download endpoint) rather than copying raw `.db` files while the server is running.
