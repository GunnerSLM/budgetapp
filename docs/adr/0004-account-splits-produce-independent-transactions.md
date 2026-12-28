# Account Splits produce independent transactions

An **Account Split** atomically creates one ordinary, independent transaction per **Account** (sharing date, payee, notes, and category) rather than linking sibling rows into a persistent group. Once saved, each **Account**'s transaction can be edited, categorized, or deleted on its own without mutating the other **Accounts**.

## Considered Options

- **Linked sibling transactions (like Transfers via `transferPeerId` or a `split_group_id`)**: Rejected because once funds land in separate **Accounts**, each ledger entry is reconciled against its own bank statement; coupled edits/deletes would cause unexpected cross-**Account** mutations and add schema/cleanup invariants for little gain.
- **Full deposit into one Account + automatic Transfer(s)**: Rejected because split direct deposits and cash allocations never pass through a single **Account** first, and creating synthetic transfers would clutter ledgers with rows that don't exist on bank statements.

## Consequences

- No new schema tables or foreign-key link columns are needed; existing dynamic **Account** balance calculations, imports, budgets, and trends work unchanged.
- **Account Split** is a creation-time flow (`Add Transaction`) only; editing a saved row in `Edit Transaction` affects only that single transaction (and still supports **Category Split**).
- Sibling transactions from an **Account Split** cannot be bulk-edited or bulk-deleted together after creation.
