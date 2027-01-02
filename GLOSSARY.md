# BudgetApp

A self-hosted budgeting application where an **Owner** runs one **Household** instance behind a reverse proxy, and each **Member** tracks their own completely isolated financial **Accounts**, categories, monthly budgets, transactions, and spending trends.

## Language

**Household**:
The single self-hosted BudgetApp instance administered by an **Owner**, hosting isolated financial workspaces for its **Members**.
_Avoid_: Tenant, organization, shared budget

**Member**:
A person authenticated via reverse-proxy headers who owns an isolated set of financial **Accounts**, categories, monthly budgets, transactions, rules, recurring items, and settings within the **Household**.
_Avoid_: User, user account, account (reserve **Account** for financial accounts)

**Owner**:
The first **Member** provisioned on initial run, who administers **Member** access (deactivation/removal), database backups, and read-only database inspection for the **Household**.
_Avoid_: Admin, superuser

**Account**:
A financial account owned by a single **Member** (checking, savings, credit card, or cash) whose balance is the sum of its opening balance and transactions.
_Avoid_: Login, user account, profile

**Account Split**:
Dividing an income or expense event across multiple **Accounts** on entry, producing one independent transaction per **Account**.
_Avoid_: Multi-account transfer, split deposit

**Category Split**:
Dividing a single transaction within one **Account** across multiple categories.
_Avoid_: Split transaction

**Category Group**:
A **Member**-owned top-level grouping of either expense or income categories used to organize monthly budgets.
_Avoid_: Budget section, category folder, parent category

**Effective Budget**:
The total amount available to spend in a category for a given month, equal to its monthly budget limit plus any positive rollover carryover from prior months.
_Avoid_: Total limit, adjusted budget, rollover limit

**Transfer**:
Two linked transactions moving money between two of a **Member**'s **Accounts**; excluded from **Cashflow**, budgets, and trends.
_Avoid_: Internal transaction, account move

**Cashflow**:
A **Member**'s non-**Transfer** income, expenses, and net savings over a time period (across all **Accounts** or a single **Account**), including archived **Accounts** and categories so historical totals reconcile.
_Avoid_: Balance change, account activity

**Statement Import**:
Reading a bank statement into a dry-run preview, then saving the selected rows to one **Account**.
_Avoid_: Upload, sync, bank feed
