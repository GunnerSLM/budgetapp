# BudgetApp — Design Specification

## 1. Product Overview & Design Principles

BudgetApp is a **personal, local-first budgeting web application** designed for a single user. It runs locally on your machine backed by a SQLite database—delivering full financial privacy, instant responsiveness, and zero cloud/hosting costs.

### Core Principles
- **Warm & minimal**: Friendly cards, generous whitespace, low visual clutter, tabular numerals, and clear at-a-glance summaries rather than dense spreadsheets.
- **Monthly clarity with sinking-fund flexibility**: Categories default to simple monthly spending caps that reset each month, while individual categories can opt into **rollover mode** for irregular expenses and sinking funds (e.g., Travel, Car Maintenance, Annual Subscriptions).
- **Low-friction data entry**: Fast manual entry paired with smart CSV/OFX bank statement imports, duplicate detection, and auto-categorization rules.
- **Honest accounting under the hood**: All monetary values are stored as signed integer minor units (cents), and internal transfers (including credit card payoffs) never double-count as spending or income.

---

## 2. Core Domain Rules

### Money Representation
- Single configurable currency (default `USD`, stored in `settings`).
- Every monetary amount is stored as an **integer in minor units (cents)**:
  - Outflows / expenses are **negative** (e.g., `-4599` = `-$45.99`).
  - Inflows / income are **positive** (e.g., `+320000` = `+$3,200.00`).
  - Budget limits are stored as **positive** integers (e.g., `50000` = `$500.00/month`).

### Accounts & Transfers
- Supported account types: `checking`, `savings`, `credit_card`, `cash`.
- **Credit card semantics**:
  - A purchase on a credit card is recorded as an expense transaction on that credit card account and counts toward that month's category budget immediately.
  - Paying off the credit card from checking is recorded as a **paired transfer** (`is_transfer = true`, linked via `transfer_peer_id`): negative in Checking, positive in Credit Card.
- **Transfers are excluded** from budget spending, income totals, and spending trend charts.
- **Account balance** = `opening_balance_cents + SUM(transactions.amount_cents)`.

### Monthly Limits & Rollover Math
- Categories are organized in a **2-level hierarchy**: `CategoryGroup` → `Category` (e.g., *Living* → *Rent*, *Utilities*, *Groceries*).
- Each expense category has a `default_monthly_limit_cents`, which can be overridden for any specific `YYYY-MM` in `monthly_budgets`.
- **Standard category (`rollover_enabled = false`)**:
  - `available = monthly_limit - spent_this_month`
  - Resets cleanly on the 1st of each month.
- **Rollover / sinking-fund category (`rollover_enabled = true`)**:
  - `carryover(M) = max(0, available(M - 1))` (or configurable to allow negative carryover; default: carry forward positive unspent balance, capped at `0` floor so a past overspend doesn't silently break future months, or optionally carry exact balance—computed deterministically from `rollover_start_month`).
  - `available(M) = carryover(M) + monthly_limit(M) - spent(M)`.

### Split Transactions
- A single transaction (e.g., a `$120` Target run) can be split across multiple categories via `transaction_splits`.
- Invariant: When splits exist for a transaction, `SUM(splits.amount_cents) === transaction.amount_cents`, and the parent transaction's `category_id` is `NULL`.
- Budget calculations and trend queries aggregate from splits when present, and from the transaction's `category_id` otherwise.

### Recurring Bills & Income (Expected Reminders)
- Recurring items define expected cadence (`weekly`, `biweekly`, `monthly`, `quarterly`, `yearly`), expected amount, account, category, and payee pattern.
- They do **not** silently create phantom ledger entries. Instead, for the active month they appear as **Upcoming / Expected** items with:
  1. **One-click "Log now"** to create the real transaction (with editable date/amount).
  2. **Auto-match on import**: When a CSV/OFX import brings in a transaction matching the recurring item's payee pattern and approximate amount/date window, it links via `recurring_item_id` and marks that occurrence as paid/received.

---

## 3. Architecture & Tech Stack

| Layer | Technology | Notes |
|---|---|---|
| **Frontend** | Vite + React + TypeScript | Fast HMR, clean SPA |
| **Styling** | Tailwind CSS | Warm/minimal design tokens, light & dark mode |
| **Charts** | Recharts | Lightweight, responsive monthly cashflow & category trend charts |
| **Data Fetching** | TanStack Query | Caching, optimistic updates, clean invalidation |
| **Routing** | React Router | Client-side views |
| **Backend API** | Hono (Node.js + TypeScript) | Lightweight, typed REST API |
| **Database** | SQLite (`better-sqlite3`) + Drizzle ORM | Single local file (`data/budget.db`), WAL mode, migrations |
| **Validation** | Zod | Shared request/response validation schemas |
| **Import Parsing** | Custom zero-dependency CSV + OFX/QFX parser (`shared/src/statementImport.ts`) | One preview module shared by the server and Demo Mode, with atomic commit on the server |

### Repository Layout
```text
budgetapp/
├── package.json              # Workspace root scripts (dev runs client + server concurrently)
├── data/                     # Git-ignored local SQLite DB (budget.db)
├── shared/                   # Shared TypeScript types, Zod schemas, currency/date helpers
│   └── src/
├── server/                   # Hono API + Drizzle ORM + SQLite
│   ├── src/
│   │   ├── index.ts          # Hono app & server bootstrap
│   │   ├── db/
│   │   │   ├── schema.ts     # Drizzle SQLite schema
│   │   │   ├── index.ts      # SQLite connection (WAL + foreign keys)
│   │   │   └── seed.ts       # Optional starter categories & sample data
│   │   ├── routes/           # accounts, categories, budgets, transactions, imports, recurring, rules, reports
│   │   └── services/         # rollover calc, CSV/OFX parser, dedupe, rule engine, recurring matcher
│   └── drizzle/              # SQL migrations
└── client/                   # Vite + React + Tailwind SPA
    └── src/
        ├── components/       # Warm/minimal UI primitives, cards, progress bars, quick-add modal
        ├── pages/            # Overview, Budget, Transactions, Accounts, Trends, Settings
        ├── hooks/            # TanStack Query hooks
        └── lib/              # API client, formatting helpers
```

---

## 4. Database Schema (SQLite + Drizzle)

### `settings`
Single-row configuration table.
- `id` (INTEGER PK, always `1`)
- `currency_code` (TEXT, default `'USD'`)
- `locale` (TEXT, default `'en-US'`)
- `theme` (TEXT: `'light' | 'dark' | 'system'`, default `'system'`)

### `accounts`
- `id` (TEXT PK, UUID)
- `name` (TEXT, NOT NULL)
- `type` (TEXT: `'checking' | 'savings' | 'credit_card' | 'cash'`, NOT NULL)
- `opening_balance_cents` (INTEGER, default `0`)
- `opening_balance_date` (TEXT, `YYYY-MM-DD`, NOT NULL)
- `is_archived` (INTEGER boolean, default `0`)
- `created_at` (TEXT ISO timestamp)

### `category_groups`
- `id` (TEXT PK)
- `name` (TEXT, NOT NULL)
- `kind` (TEXT: `'expense' | 'income'`, NOT NULL)
- `sort_order` (INTEGER, default `0`)

### `categories`
- `id` (TEXT PK)
- `group_id` (TEXT FK → `category_groups.id`, NOT NULL)
- `name` (TEXT, NOT NULL)
- `icon` (TEXT, nullable)
- `color` (TEXT, nullable)
- `default_monthly_limit_cents` (INTEGER, default `0`)
- `rollover_enabled` (INTEGER boolean, default `0`)
- `rollover_start_month` (TEXT `YYYY-MM`, nullable)
- `is_archived` (INTEGER boolean, default `0`)
- `sort_order` (INTEGER, default `0`)

### `monthly_budgets`
Per-month overrides for a category's monthly limit.
- `id` (TEXT PK)
- `category_id` (TEXT FK → `categories.id`, NOT NULL)
- `month` (TEXT `YYYY-MM`, NOT NULL)
- `limit_cents` (INTEGER, NOT NULL)
- Unique index on `(category_id, month)`.

### `transactions`
- `id` (TEXT PK)
- `account_id` (TEXT FK → `accounts.id`, NOT NULL)
- `date` (TEXT `YYYY-MM-DD`, NOT NULL)
- `payee` (TEXT, NOT NULL)
- `notes` (TEXT, nullable)
- `amount_cents` (INTEGER, NOT NULL — negative = outflow, positive = inflow)
- `category_id` (TEXT FK → `categories.id`, nullable — `NULL` if uncategorized, transfer, or split)
- `is_transfer` (INTEGER boolean, default `0`)
- `transfer_peer_id` (TEXT FK → `transactions.id`, nullable)
- `recurring_item_id` (TEXT FK → `recurring_items.id`, nullable)
- `import_hash` (TEXT, nullable — for CSV deduplication)
- `external_id` (TEXT, nullable — OFX `FITID` or CSV external ID when available)
- `created_at` (TEXT ISO timestamp)
- `updated_at` (TEXT ISO timestamp)
- Indexes on `(date)`, `(account_id, date)`, `(import_hash)`, `(account_id, external_id)`.

### `transaction_splits`
- `id` (TEXT PK)
- `transaction_id` (TEXT FK → `transactions.id` ON DELETE CASCADE, NOT NULL)
- `category_id` (TEXT FK → `categories.id`, NOT NULL)
- `amount_cents` (INTEGER, NOT NULL)
- `memo` (TEXT, nullable)

### `recurring_items`
- `id` (TEXT PK)
- `name` (TEXT, NOT NULL)
- `payee_pattern` (TEXT, NOT NULL — used for import auto-matching)
- `account_id` (TEXT FK → `accounts.id`, NOT NULL)
- `category_id` (TEXT FK → `categories.id`, NOT NULL)
- `amount_cents` (INTEGER, NOT NULL — negative for bill, positive for income)
- `cadence` (TEXT: `'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'yearly'`, NOT NULL)
- `next_due_date` (TEXT `YYYY-MM-DD`, NOT NULL)
- `is_active` (INTEGER boolean, default `1`)

### `categorization_rules`
- `id` (TEXT PK)
- `match_field` (TEXT: `'payee' | 'notes'`, default `'payee'`)
- `match_type` (TEXT: `'contains' | 'exact' | 'starts_with' | 'regex'`, default `'contains'`)
- `pattern` (TEXT, NOT NULL)
- `assign_category_id` (TEXT FK → `categories.id`, nullable)
- `rename_payee` (TEXT, nullable)
- `priority` (INTEGER, default `0`)
- `is_active` (INTEGER boolean, default `1`)

### `import_profiles`
Saved CSV column mappings per bank/account so repeat imports take one click.
- `id` (TEXT PK)
- `name` (TEXT, NOT NULL — e.g., "Chase Checking CSV")
- `account_id` (TEXT FK → `accounts.id`, nullable)
- `date_column` (TEXT, NOT NULL)
- `date_format` (TEXT, NOT NULL)
- `payee_column` (TEXT, NOT NULL)
- `amount_column` (TEXT, nullable)
- `inflow_column` (TEXT, nullable — for banks that split Debit/Credit columns)
- `outflow_column` (TEXT, nullable)
- `invert_sign` (INTEGER boolean, default `0`)
- `skip_rows` (INTEGER, default `0`)

---

## 5. REST API Surface

All endpoints are served under `/api` and return JSON.

- **Settings**: `GET /api/settings`, `PATCH /api/settings`
- **Accounts**: `GET /api/accounts` (includes computed balances), `POST /api/accounts`, `PATCH /api/accounts/:id`, `DELETE /api/accounts/:id`
- **Categories & Groups**:
  - `GET /api/categories` (grouped tree)
  - `POST /api/category-groups`, `PATCH /api/category-groups/:id`, `DELETE /api/category-groups/:id`
  - `POST /api/categories`, `PATCH /api/categories/:id`, `DELETE /api/categories/:id`
- **Monthly Budget**:
  - `GET /api/budgets/:month` (`YYYY-MM` — returns groups, categories, limits, carryover, spent, remaining, plus summary totals)
  - `PUT /api/budgets/:month/categories/:categoryId` (set month override or update default)
- **Transactions**:
  - `GET /api/transactions` (filters: `month`, `accountId`, `categoryId`, `search`, `uncategorizedOnly`, pagination)
  - `POST /api/transactions` (supports standard expense/income, paired transfer, and splits)
  - `PATCH /api/transactions/:id`
  - `DELETE /api/transactions/:id` (cleans up paired transfer peer if applicable)
- **Import Pipeline**:
  - `GET /api/import-profiles`, `POST /api/import-profiles`, `DELETE /api/import-profiles/:id`
  - `POST /api/imports/preview` (upload CSV/OFX + mapping → returns parsed rows, duplicate flags, auto-matched categories from rules, and matched recurring items without writing to DB)
  - `POST /api/imports/commit` (commits user-confirmed rows in a single SQLite transaction)
- **Rules**: `GET /api/rules`, `POST /api/rules`, `PATCH /api/rules/:id`, `DELETE /api/rules/:id`, `POST /api/rules/apply` (retroactively apply rules to uncategorized transactions)
- **Recurring**:
  - `GET /api/recurring` (includes upcoming occurrences for a given month and whether each is matched/logged)
  - `POST /api/recurring`, `PATCH /api/recurring/:id`, `DELETE /api/recurring/:id`
  - `POST /api/recurring/:id/log` (one-click create transaction and advance `next_due_date`)
- **Reports / Trends**:
  - `GET /api/reports/overview?month=YYYY-MM`
  - `GET /api/reports/trends?months=6|12` (monthly income vs. expenses, net savings, and category spending series)

---

## 6. Key Workflows

### CSV / OFX Import & Deduplication
1. User selects an account and drops a `.csv`, `.ofx`, or `.qfx` file.
2. For `.ofx`/`.qfx`, columns and signs are detected automatically; for `.csv`, user picks a saved `ImportProfile` or maps columns visually (with option to save the profile).
3. Server runs a **dry-run preview**:
   - Computes `import_hash = sha256(account_id | date | amount_cents | normalized_payee)` (and checks `external_id` for OFX, and for CSV files with an `External ID`, `FITID`, or `Transaction ID` column).
   - Flags likely duplicates (unchecked by default, user can override).
   - Runs active `categorization_rules` in priority order to pre-fill categories and clean payee names.
   - Checks `recurring_items` for likely bill/income matches (same Account and direction, matching payee pattern, within ±15% of the amount, and within 3 days of the due date for weekly, 6 for biweekly, or 10 for other cadences).
4. User reviews the clean preview list, tweaks any categories if desired, and clicks **Import**.

### Split Transaction UX
- In the transaction editor drawer, clicking **"Split"** expands an inline list of category + amount rows with a live "Remaining to allocate: `$0.00`" indicator. Save is enabled once the split sum matches the total.

---

## 7. UI / UX Design (Warm & Minimal)

### Visual System
- **Palette**: Warm off-white canvas (`#FAF8F5`) with crisp white cards (`#FFFFFF`), soft stone borders (`#EAE6DF`), deep charcoal ink (`#1F1E1C`), muted sage green for healthy budgets/income (`#3D7A5A`), warm amber for nearing limit (`#C88A2E`), and muted terracotta for over-budget (`#C4513B`). Matching warm-slate dark mode.
- **Typography**: Clean geometric/humanist sans (e.g., Inter / Plus Jakarta Sans) with `font-variant-numeric: tabular-nums` on all currency figures.
- **Low clutter**: Generous card padding, subtle borders instead of heavy drop shadows, progressive disclosure (details open in clean slide-over drawers rather than cramped inline tables).

### Navigation & Screens
Simple left sidebar (collapses cleanly on smaller viewports) with 5 core views + a persistent **"+ Add Transaction"** primary button (shortcut `n`):

1. **Overview (Home)**
   - Month switcher (`< Dec 2026 >`) at top.
   - 3 warm summary cards: **Income**, **Spent**, **Remaining** (with soft progress indicator).
   - **Budget Snapshot**: Top/active categories or categories nearing/over limit with clean rounded progress bars.
   - **Upcoming Bills & Income**: Next 14 days of expected recurring items with one-click **"Log"** button.
   - **Recent Activity**: Last 5–8 transactions with quick link to full ledger.
2. **Budget**
   - Month selector + summary bar (Total Budgeted vs. Total Spent vs. Remaining).
   - Grouped category cards (e.g., *Living*, *Food*, *Lifestyle*, *Sinking Funds*).
   - Each category row shows: Name, Rollover badge (if enabled, showing `+carryover`), soft progress bar, `Spent / Limit`, and `Remaining`.
   - Click any limit to edit for this month (or update default); toggle rollover in category settings.
3. **Transactions**
   - Clean search bar + filter chips (Account, Category, Uncategorized, Transfers) + **"Import CSV/OFX"** button.
   - Chronological transaction list grouped by date, showing payee, category pill (or "Split (2)"), account badge, and right-aligned tabular amount.
   - Clicking a row opens a calm slide-over detail drawer to edit, split, convert to transfer, or create an auto-categorization rule from that payee.
4. **Accounts**
   - Friendly cards grouped by Cash (Checking, Savings, Cash) and Credit Cards, showing current balance and last transaction date.
   - Add/edit/archive accounts and log quick transfers between accounts.
5. **Trends**
   - Toggle between 6-month and 12-month windows.
   - **Monthly Cashflow** bar chart (Income vs. Expenses + Net saved).
   - **Spending by Category** breakdown (donut/horizontal bars for selected period + multi-month trend line for any clicked category).
6. **Settings** (footer link in sidebar)
   - Currency & theme preference, Category & Group management, Auto-categorization Rules manager, Recurring Items manager, and Saved Import Profiles.

---

## 8. Phased Implementation Plan

### Phase 1: Foundation & Core Ledger
- Initialize workspace (`shared`, `server`, `client`), Tailwind warm/minimal theme, Hono server, Drizzle + SQLite setup & migrations.
- Seed sensible default category groups/categories (editable/deletable).
- Build **Accounts** CRUD + balance calculation.
- Build **Transactions** CRUD (including transfers and split transactions) + Quick-Add modal.

### Phase 2: Monthly Budget & Rollovers
- Build **Categories & Groups** management and **Monthly Budget** API with deterministic rollover carryover calculation.
- Build the **Budget** screen with grouped progress cards, inline limit editing, and rollover badges.
- Build the **Overview** screen with monthly summary cards and budget snapshot.

### Phase 3: CSV/OFX Import, Rules & Recurring Bills
- Build **Auto-Categorization Rules** engine & CRUD UI.
- Build **CSV/OFX Import** wizard (file upload, column mapping + saved profiles, dry-run preview with duplicate detection & rule matching, atomic commit).
- Build **Recurring Bills & Income** CRUD, upcoming reminders on Overview, one-click logging, and import auto-matching.

### Phase 4: Trends, Polish & Verification
- Build **Trends** page (6/12-month cashflow & category breakdown charts).
- Polish empty states, keyboard shortcuts (`n` to add transaction), light/dark theme toggle, and responsive layout.
- End-to-end verification with unit tests for financial math (rollovers, splits, transfers, deduplication) and live browser smoke test.
