<img src="assets/icon.svg" width="64" height="64" alt="">

# BudgetApp

A local-first, self-hosted personal and household budgeting web app backed by SQLite.

## Quick Start

### Local Development

```bash
npm install
npm run dev
```

Starts the Hono API on `http://localhost:3001` and the Vite client on `http://localhost:5173`. Local development uses an automatic `DEV_AUTH_*` fallback when `NODE_ENV !== 'production'` and `TRUST_PROXY !== 'true'`.

### Self-Hosted Docker Deployment

```bash
docker compose up -d --build
```

BudgetApp runs as a single container serving both `/api/*` and the built React SPA with persistent SQLite storage at `/data/budget.db`. See [docs/deployment.md](docs/deployment.md) for environment variables, healthcheck details, and reverse-proxy examples (Authelia, Authentik, Cloudflare Access, Tailscale Serve).

## Scripts

- `npm run dev` — Run API and client dev servers concurrently
- `npm run build` — Build `@budgetapp/shared`, `@budgetapp/server`, and `@budgetapp/client`
- `npm start` — Run the compiled Node server (`server/dist/index.js`)
- `npm test` — Run the Vitest test suite
