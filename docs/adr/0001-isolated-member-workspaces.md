# Isolated per-Member workspaces under a single Household

Each **Member** in the **Household** owns a completely isolated set of financial **Accounts**, categories, monthly budgets, transactions, rules, recurring items, and settings—scoped by `member_id`. Nothing financial is shared between **Members**; the **Owner** only administers access and backups for the **Household** instance.

## Considered Options

- **Shared Household budget (single workspace)**: Rejected because **Members** should only see their own **Accounts** and finances.
- **Per-Member private Accounts + optional Shared Accounts**: Rejected to avoid cross-member transfer invariants, partial-visibility budget totals, and permission complexity.
- **Multi-tenant Households (SaaS)**: Rejected because this deployment serves a single self-hosted **Household**.

## Consequences

- Every financial table and `settings` is scoped by `member_id`, preserving all existing single-ledger invariants (transfers, splits, rollovers, account balances) without cross-member edge cases.
- Pre-existing single-user data in `budget.db` is migrated to the first-run **Owner**; every subsequent **Member** starts with a clean slate (fresh seeded starter categories and settings).
