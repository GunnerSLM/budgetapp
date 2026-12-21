<img src="assets/icon.svg" width="64" height="64" alt="BudgetApp icon">

# BudgetApp

[![CI](https://github.com/GunnerSLM/budgetapp/actions/workflows/ci.yml/badge.svg)](https://github.com/GunnerSLM/budgetapp/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

A local-first, self-hosted personal and household budgeting web app backed by SQLite.

## Features

- **Monthly Budgets & Rollovers** — Grouped expense categories with default monthly limits, per-month overrides, and deterministic rollover carryover.
- **Full Ledger** — Accounts with dynamically computed balances, transfers, split transactions, search, and inline quick-add (`n` shortcut).
- **CSV & OFX/QFX Statement Imports** — Saved column-mapping profiles, dry-run preview, duplicate detection, and atomic SQLite commits.
- **Categorization Rules** — Priority-ordered payee matching (contains, starts with, exact, or ReDoS-safe regex) with bulk apply.
- **Recurring Bills & Income** — Expected payment reminders with auto-matching on import and automatic due-date advancement.
- **Trends & Reporting** — Spending breakdowns, income vs. expenses, and cash-flow charts across months.
- **Self-Hosted Multi-Member Households** — Isolated member workspaces authenticated via your reverse proxy (Authelia, Authentik, Cloudflare Access, Tailscale Serve) plus Owner-only online SQLite backups.
- **Light & Dark Themes** — Responsive React UI with zero-flash theme persistence.

## Quick Start

### Local Development

```bash
npm install
npm run dev
```

Starts the Hono API on `http://localhost:3001` and the Vite client on `http://localhost:5173`. Local development uses an automatic `DEV_AUTH_*` fallback when `NODE_ENV !== 'production'` and `TRUST_PROXY !== 'true'`.

### Self-Hosted Docker Deployment

```bash
cp .env.example .env
# Edit .env to match your reverse proxy's identity headers
docker compose up -d --build
```

BudgetApp runs as a single container serving both `/api/*` and the built React SPA with persistent SQLite storage at `/data/budget.db`. See [docs/deployment.md](docs/deployment.md) for environment variables, healthcheck details, and reverse-proxy examples.

> **Security note:** BudgetApp delegates authentication to your reverse proxy. Never expose the container directly to the public internet—keep it behind a trusted proxy that authenticates users and strips/overwrites incoming identity headers.

## Tech Stack

- **Backend:** TypeScript, [Hono](https://hono.dev/), [Drizzle ORM](https://orm.drizzle.team/), SQLite (`better-sqlite3`, WAL mode)
- **Frontend:** React 19, Vite, Tailwind CSS v4, TanStack Query, Recharts
- **Shared:** Zod schemas, integer-cent currency math, and calendar date helpers (`@budgetapp/shared`)

## Scripts

- `npm run dev` — Run API and client dev servers concurrently
- `npm run build` — Build `@budgetapp/shared`, `@budgetapp/server`, and `@budgetapp/client`
- `npm start` — Run the compiled Node server (`server/dist/index.js`)
- `npm test` — Run the Vitest test suite
- `npm run check` — Run tests, architecture guardrails, typechecks, and production builds

## Documentation

- [Deployment Guide](docs/deployment.md) — Docker Compose, environment variables, reverse proxies, and backups
- [Design Spec](DESIGN.md) — Product scope, data model, and UI design
- [Domain Glossary](GLOSSARY.md) — Core domain terminology
- [Architecture Decision Records](docs/adr/) — Member workspaces, reverse-proxy auth, and single-container deployment

## License

[MIT](LICENSE)
