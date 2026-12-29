# Owner-only read-only Database Inspector across the Household

The **Owner** can inspect all 11 application tables and database metadata across the **Household** SQLite file through a strictly read-only Database Inspector (`/admin/data`, backed by `requireOwner` endpoints under `/api/admin/data`). This matches the existing **Owner** trust boundary of `/api/admin/backup` while keeping all writes routed through validated domain endpoints so financial invariants cannot be bypassed.

## Considered Options

- **Scope the inspector to the Owner's own Member workspace**: Rejected because the **Owner** already has access to the full SQLite file via backups and needs Household-wide visibility when debugging self-hosted instance issues.
- **Expose per-Member self-inspection**: Rejected to avoid adding a parallel inspection surface for regular **Members** when this is an operator tool for the **Household** **Owner**.
- **Allow inline CRUD edits or arbitrary SQL**: Rejected because direct table mutations bypass paired **Transfer** cleanup, **Category Split** sum checks, and foreign-key constraints.
- **Dynamic `sqlite_master` table discovery**: Rejected in favor of an explicit schema-backed allowlist of the 11 application tables so SQL identifiers are never interpolated from user input and SQLite internal tables stay out of the UI.

## Consequences

- Extends the **Owner**'s operational visibility in [0001-isolated-member-workspaces.md](./0001-isolated-member-workspaces.md) from raw SQLite backup downloads to in-app read-only inspection across all **Members'** rows; non-**Owners** receive `403` from the API and are silently redirected to Overview in the UI.
- Adding a new application table to `server/src/db/schema.ts` requires registering it in the inspector's explicit table allowlist to appear in `/admin/data`.
