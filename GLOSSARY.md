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
The first **Member** provisioned on initial run, who administers **Member** access (deactivation/removal) and database backups for the **Household**.
_Avoid_: Admin, superuser

**Account**:
A financial account owned by a single **Member** (checking, savings, credit card, or cash) whose balance is the sum of its opening balance and transactions.
_Avoid_: Login, user account, profile
