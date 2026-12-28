# Self-hosted single-container SQLite server with installable PWA client

BudgetApp runs as a single self-hosted Docker container (compiled Node/Hono server serving both `/api/*` and the built React client, backed by a single SQLite database on a persistent volume) behind a reverse proxy. Rather than maintaining separate native binaries, BudgetApp is distributed as an **installable Progressive Web App (PWA)** with an app-grade mobile layout (bottom tab bar, Quick-Add sheet, safe-area insets) so **Members** can install it directly to iOS, Android, and desktop home screens from the **Household**'s HTTPS URL.

## Considered Options

- **Tauri v2 thin desktop wrapper**: Originally selected (former ADR-0003) and dropped because an installable PWA covers desktop and mobile from one codebase with zero native build tooling, signing certificates, or platform-specific release pipelines.
- **Native mobile wrapper or rewrite (Capacitor, Tauri v2 Mobile, React Native / SwiftUI)**: Rejected because the **Household** does not need native-only device APIs (Share Sheet, widgets, biometrics, push notifications), and native shells add Apple/Google signing overhead and cross-origin reverse-proxy auth friction.
- **Standalone local-only app (on-device SQLite)**: Rejected because multiple **Members** on different devices need a shared live server behind a reverse proxy, and a local SQLite file cannot be safely shared across machines.
- **Cloud-hosted Postgres + separate frontend CDN**: Rejected because SQLite in WAL mode easily handles a single **Household**'s traffic with zero database operations and preserves all existing Drizzle SQLite migrations and tests.

## Consequences

- `@budgetapp/shared` and `@budgetapp/server` must emit production JavaScript build artifacts (not just `tsc --noEmit`).
- Live WAL SQLite backups must use SQLite's online backup API (exposed via an **Owner**-only download endpoint) rather than copying raw `.db` files while the server is running.
- **Members** must access the **Household** server over a valid HTTPS origin (e.g., Tailscale Serve, Cloudflare Tunnel/Access, or reverse proxy with TLS) for iOS/Android standalone PWA installation and auth cookies to work reliably.
- Any service worker added for PWA installability must never cache `/api/*` or HTML navigation responses, preventing stale financial balances and reverse-proxy authentication redirect loops.
