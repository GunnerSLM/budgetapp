# Reverse-proxy header authentication with auto-provisioning

BudgetApp delegates authentication to an external reverse proxy (such as Authelia, Authentik, Cloudflare Access, or Tailscale Serve) by reading configurable identity headers (`AUTH_HEADER_USER`, `AUTH_HEADER_EMAIL`, `AUTH_HEADER_NAME`), guarded by `TRUST_PROXY=true` in production. The first authenticated identity becomes the **Owner**; subsequent proxy-authenticated identities are auto-provisioned as **Members**, and the **Owner** can deactivate or remove **Members** in Settings.

## Considered Options

- **Built-in email + password sessions**: Rejected to avoid maintaining password storage, resets, and session security when a self-hosted reverse proxy already handles authentication.
- **OAuth / OIDC integration**: Rejected as unnecessary complexity when the reverse proxy can terminate OIDC/SSO upstream.
- **Owner-managed invite/allowlist before first login**: Rejected because the reverse proxy already gates who can reach the server; auto-provisioning removes onboarding friction while **Owner** deactivation remains available.

## Consequences

- BudgetApp must never be exposed directly to the public internet without a trusted reverse proxy stripping spoofed identity headers.
- Local development (`npm run dev`) uses a `DEV_AUTH_*` environment fallback when `NODE_ENV !== 'production'` and `TRUST_PROXY !== 'true'` so developers do not need to run a local proxy.
