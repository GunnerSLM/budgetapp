# Self-Hosted Deployment Guide

BudgetApp is packaged as a single-container Docker image that serves both the `/api/*` backend and the compiled React SPA, backed by a SQLite database on a persistent `/data` volume.

> **Security requirement:** BudgetApp delegates authentication to your reverse proxy (see [ADR-0002](adr/0002-reverse-proxy-header-auth.md)). Never expose BudgetApp directly to the public internet—always place it behind a trusted reverse proxy that authenticates users and strips/overwrites incoming identity headers.

---

## Quick Start (Docker Compose)

```bash
docker compose up -d --build
```

By default, [docker-compose.yml](../docker-compose.yml):
- Binds to `127.0.0.1:3001` on the host so only a local reverse proxy can reach it.
- Stores the SQLite database at `/data/budget.db` inside the persistent `budgetapp_data` named volume.
- Enables `TRUST_PROXY=true` with standard `Remote-User`, `Remote-Email`, and `Remote-Name` headers.
- Runs as the non-root `node` user (`UID 1000`) and monitors health via `GET /api/health`.

The first authenticated user who accesses BudgetApp becomes the **Owner**; subsequent proxy-authenticated users are auto-provisioned as **Members** and can be managed in **Settings → Members**.

---

## Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3001` | HTTP port the container listens on (and host port in `docker-compose.yml`). |
| `BIND_HOST` | `127.0.0.1` | Host interface `docker-compose.yml` binds to. Keep `127.0.0.1` unless reaching the container over a trusted private network. |
| `DATABASE_PATH` | `/data/budget.db` | Path to the SQLite database inside the container. |
| `TRUST_PROXY` | `true` | Must be `true` in production (`NODE_ENV=production`) to trust reverse-proxy identity headers. |
| `AUTH_HEADER_USER` | `Remote-User` | Header containing the stable unique user identifier (required for authenticated requests). |
| `AUTH_HEADER_EMAIL` | `Remote-Email` | Optional header containing the user's email address. |
| `AUTH_HEADER_NAME` | `Remote-Name` | Optional header containing the user's display name. |
| `CORS_ORIGIN` | _(empty)_ | Optional comma-separated list of allowed cross-origin URLs (e.g. `https://budget.example.com` or Tauri desktop origins). Leave empty when serving the SPA from the same origin. |
| `PUBLIC_URL` | _(empty)_ | Optional public reverse-proxy URL (`http://` or `https://`, e.g. `https://budget.example.com` or `https://<machine>.<tailnet>.ts.net`). When `TRUST_PROXY=true`, unauthenticated browser navigations via a local/container host redirect (`302`) here with path and query preserved, and `401` `/api/*` responses include `publicUrl`. |

---

## Reverse-Proxy Examples

### 1. Authelia (with Caddy)

Authelia emits `Remote-User`, `Remote-Email`, and `Remote-Name` by default, which match BudgetApp's default `AUTH_HEADER_*` values.

```caddyfile
budget.example.com {
    forward_auth authelia:9091 {
        uri /api/authz/forward-auth
        copy_headers Remote-User Remote-Groups Remote-Email Remote-Name
    }
    reverse_proxy 127.0.0.1:3001
}
```

> **Tip:** If Caddy runs in Docker on the same user-defined bridge network as BudgetApp, replace `127.0.0.1:3001` with `budgetapp:3001` and remove the host `ports:` mapping from `docker-compose.yml`.

### 2. Authentik (Forward Auth with Nginx / Caddy)

Configure an Authentik Proxy Provider in **Forward auth (single application)** mode and map BudgetApp to Authentik's headers:

```bash
# .env alongside docker-compose.yml
AUTH_HEADER_USER=X-authentik-username
AUTH_HEADER_EMAIL=X-authentik-email
AUTH_HEADER_NAME=X-authentik-name
```

Example Caddy configuration forwarding to Authentik's embedded outpost:

```caddyfile
budget.example.com {
    reverse_proxy /outpost.goauthentik.io/* authentik:9000

    forward_auth authentik:9000 {
        uri /outpost.goauthentik.io/auth/caddy
        copy_headers X-Authentik-Username X-Authentik-Groups X-Authentik-Email X-Authentik-Name X-Authentik-Uid
        trusted_proxies private_ranges
    }

    reverse_proxy 127.0.0.1:3001
}
```

### 3. Cloudflare Access (with Cloudflare Tunnel)

When routing traffic through a Cloudflare Tunnel (`cloudflared`) protected by a Cloudflare Access policy, Cloudflare injects `Cf-Access-Authenticated-User-Email` on authenticated requests and strips client-supplied `Cf-Access-*` headers at the edge.

```bash
# .env alongside docker-compose.yml
AUTH_HEADER_USER=Cf-Access-Authenticated-User-Email
AUTH_HEADER_EMAIL=Cf-Access-Authenticated-User-Email
AUTH_HEADER_NAME=Cf-Access-Authenticated-User-Email
```

Point your Cloudflare Tunnel ingress rule at `http://127.0.0.1:3001` (or `http://budgetapp:3001` on a shared Docker network) and ensure the origin is **not** directly reachable from the public internet (only through the tunnel).

### 4. Tailscale Serve

Tailscale Serve automatically terminates HTTPS on your tailnet and injects `Tailscale-User-Login` and `Tailscale-User-Name` headers for authenticated tailnet peers while stripping spoofed headers from clients.

```bash
# .env alongside docker-compose.yml
AUTH_HEADER_USER=Tailscale-User-Login
AUTH_HEADER_EMAIL=Tailscale-User-Login
AUTH_HEADER_NAME=Tailscale-User-Name
PUBLIC_URL=https://<machine>.<tailnet>.ts.net
```

Setting `PUBLIC_URL` ensures that if a **Member** opens the container directly on a local host (such as `http://localhost:3001` or a `.orb.local` address) without Tailscale identity headers, browser navigations automatically redirect to your Tailscale Serve URL while keeping `/api/health` and static/PWA assets directly accessible.

Start the container with `docker compose up -d`, then expose it to your tailnet:

```bash
tailscale serve --bg http://127.0.0.1:3001
```

---

## Healthcheck

`GET /api/health` is intentionally unauthenticated so Docker, reverse proxies, and uptime monitors can probe container readiness without supplying identity headers:

- Returns `200 OK` with `{"ok":true}` when the server and SQLite database are responsive.
- Returns `503 Service Unavailable` with `{"ok":false,"error":"Database unavailable"}` if SQLite cannot be queried.

The `Dockerfile` wires this endpoint into Docker's native `HEALTHCHECK`.

---

## Persistence & Backups

- The SQLite database runs in **WAL mode** inside `/data/budget.db` (alongside `-wal` and `-shm` files).
- **Do not** copy raw `.db` files directly while the container is running; instead, use the **Owner**-only online backup download in **Settings → Backups** (`GET /api/owner/backup`), which uses SQLite's online backup API to produce a consistent snapshot.
- If you mount a host directory instead of the named volume (`./data:/data`), ensure it is writable by UID/GID `1000` (`node` inside the container).
