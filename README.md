# StockPilot

A procurement decision system for the **E-Commerce Inventory & Supplier Restock
Specialist** role. It answers four questions in one place: how much to order,
from whom, at what landed cost and risk, and when a human must escalate.

It watches an inventory sheet, forecasts demand with uncertainty, identifies the
SKUs that will run out before their next delivery can arrive, compares supplier
quotes, enforces category budgets, drafts purchase orders and sends supplier
email only after a human approves. Every scan, forecast, supplier comparison,
budget decision and dispatch is written back to Google Sheets with a decision
trace.

Two independent projects:

| Project | Stack | Deploy target |
|---|---|---|
| `web/` | Next.js 15.5, React 19, Tailwind 3.4 | Vercel Hobby |
| `api/` | NestJS 11, TypeScript, Node 22 | Render Free |

The contract between them is [`api/openapi.yaml`](api/openapi.yaml). The web app
generates its types from that document with `openapi-typescript`.

## The loop

```
GitHub Actions cron (03:00 UTC)          manual "Run a scan" in the UI
            |                                        |
            +----------------+-----------------------+
                             v
              POST /api/agent/run  (or /api/cron/stock-check + bearer secret)
                             |
                             v
              forecast demand, safety stock and stockout risk
              7-day and 30-day demand, weekday factors, damped trend
                             |
                             v
              source suppliers
              hard filters, landed cost, lead time, reliability, MOQ, capacity
              bounded split only when it saves at least 4%
                             |
                             v
              allocate category budgets
              protect critical lines, reduce, defer, or require an override
                             |
                             v
              apply guardrails
              integer, MOQ, pack size, maximum cover, per-PO ceiling
                             |
                             v
              build a decision trace and draft purchase orders
              purchase_orders + purchase_order_items, status = pending_approval
                             |
                             v
              human approves a line or a supplier basket
                             |
              +--------------+--------------+
              v                             v
       Resend supplier email          Calendar delivery follow-up
                             |
                             v
              status = sent, activity_log updated
                             |
                             v
              signed supplier confirmation webhook
              confirmed or partially_confirmed, confirmed quantity stored
                             |
                             v
              analytics, supplier scorecards and a bounded learning loop
```

Nothing is sent from the scan itself. A scan only creates drafts. The
deterministic engines own the quantity, the supplier and the spend; Gemini adds
narrative and email copy. That keeps the model out of the part where a
hallucination would be expensive.

## What the UI shows

- **Dashboard** - critical and at-risk counts, priority queue by days of cover,
  stock value, latest run, supplier exposure.
- **Control tower** - committed and pending spend, category budgets, escalations
  for lines no supplier can deliver before stockout, supplier baskets, supplier
  scorecards and the active learning loop.
- **Review queue** - one draft at a time, with the forecast, supplier
  comparison, guardrails, budget allocation, decision trace, rationale and the
  exact supplier email that approval will send.
- **Scenario simulator** - a read-only what-if for a demand multiplier, a
  supplier delay and a budget cap. It never creates or sends a purchase order.
- **Purchase orders** - every draft and its state, filterable, with audit fields
  including the confirmed quantity from the supplier webhook.
- **Agent runs** - scan history, model, token use, duration, savings, budget used
  and the orders each run produced.
- **Settings** - effective guardrails, model routing, integration health and the
  scheduled scan configuration.

## The decision pipeline

Every SKU runs through the same deterministic pipeline. The same numbers feed the
plan and the decision trace, so the explanation cannot drift from the decision.

### 1. Forecast and stockout risk

```
demand          = blend of 7-day and 30-day averages, weekday factor, damped trend
safety_stock    = 1.65 x residual sigma x sqrt(lead_time)
reorder_point   = forecast demand over lead time + safety_stock
days_of_cover   = on_hand / forecast daily demand
stockout_risk   = P(demand over lead time > on_hand + on_order)
critical        = cover < lead_time_days
at_risk         = cover < lead_time_days + safety_stock_days
```

### 2. Supplier sourcing

Hard filters run before scoring. A quote is excluded when freight is missing, the
quote is expired, the supplier is inactive, capacity is zero, the MOQ exceeds
capacity, or the lead time misses the stockout window plus a two-day buffer.

Eligible quotes are scored on normalised landed cost (45%), lead time (25%),
reliability (20%) and MOQ (10%). Lower is better. A split is used only when it
saves at least 4% of line value, each line still meets MOQ and pack size, and no
SKU uses more than two suppliers. A bounded learning bias adjusts landed cost,
never the hard filters.

### 3. Category budget

Critical lines are protected first. The rest are ranked by margin protected per
ETB, then reduced before being deferred. If the protected plan still exceeds the
cap, the allocation returns `requires_override` with a written reason. Critical
lines that cannot arrive before stockout are escalated with the fastest quote and
its lateness instead of being silently dropped.

### 4. Guardrails

1. Quantity is a positive whole number.
2. Raised to the supplier MOQ.
3. Rounded up to a whole pack multiple.
4. Capped at `MAX_COVER_DAYS` of cover so the warehouse does not over-order.
5. Reduced to stay under `PO_CEILING_ETB`.
6. If even the MOQ breaks the ceiling, the draft is blocked and reported under
   `skipped` instead of being written.

Gemini writes the rationale and email copy only. It never sets the quantity, the
supplier or the spend. Every adjustment is stored in the order rationale and the
decision trace.

## Reliability

- **Model fallback.** `gemini-3.8-flash` is primary; `gemini-3.5-flash-lite` is
  the fallback. Each model gets two attempts on 429/5xx. If both fail, the run
  continues with a deterministic plan, recorded as
  `deterministic-fallback`, so a scan never silently dies.
- **Email consistency.** The final quantity and delivery date are appended by the
  system. Model email copy that contains digits is rejected in favour of the
  deterministic template, so a guardrail adjustment cannot leave a stale number
  in the supplier email.
- **Approval is idempotent.** Approving an already sent order returns the current
  state and does not send again. Rejected orders cannot be approved.
- **Calendar is secondary.** If the email sends but the calendar call fails, the
  order stays `sent` and the failure is written to `activity_log`. The user is
  never told the email failed when it did not.
- **One scan at a time.** A second concurrent run gets HTTP 409.
- **Cron auth.** The scheduled endpoint requires a timing-safe bearer secret.
- **Secrets stay out of Git.** `.env` and `secrets/` are ignored. The Docker image
  mounts the service account key at runtime instead of baking it in.

## Local setup

### Prerequisites

- Node 22
- A Google Cloud project with Sheets and Calendar APIs enabled
- A service account JSON key
- A Google Sheet shared with the service account as Editor. The seeder creates
  every tab it needs:
  `inventory`, `suppliers`, `supplier_quotes`, `budgets`, `demand_history`,
  `purchase_orders`, `purchase_order_items`, `activity_log`, `runs`,
  `agent_memory`
- A Google Calendar shared with the service account with "Make changes and see
  all event details"
- A Gemini API key (free tier)
- A Resend API key (free tier)

### Seed the Sheet

The authoritative headers and demo rows live in [`seed/`](seed/). One command
creates missing tabs, clears the existing ones and writes every row:

```bash
node scripts/seed-sheet.cjs
node scripts/seed-sheet.cjs --dry-run   # parse and report only
```

The seed has 18 SKUs, 10 suppliers, 44 quotes, 4 category budgets and 1,620
demand rows. It is safe to re-run: the Sheet always ends up matching the CSVs.

### Run it

```bash
cp .env.example .env
# fill in the values, then:
cd api && npm install && npm run start:dev
cd web && npm install && npm run dev
```

Open `http://localhost:3000`.

### Run it with Docker

```bash
docker compose up --build
```

- web: `http://localhost:3000`
- api: `http://localhost:4000/api`
- `secrets/service-account.json` is mounted read-only into the API container.

## Environment

| Variable | Purpose |
|---|---|
| `GOOGLE_SERVICE_ACCOUNT_FILE` | Path to the service account JSON |
| `GOOGLE_SHEET_ID` | Spreadsheet id from the Sheet URL |
| `GOOGLE_CALENDAR_ID` | Calendar that receives delivery follow-ups |
| `GEMINI_API_KEY` | Gemini API key |
| `GEMINI_MODEL` / `GEMINI_FALLBACK_MODEL` | Model routing |
| `EMAIL_PROVIDER` | `resend` or `smtp` |
| `RESEND_API_KEY` | Resend key |
| `MAIL_FROM` | Sender. With the shared test sender this must be `onboarding@resend.dev` |
| `MAIL_TO_OVERRIDE` | Redirects all supplier mail to one inbox during testing |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` | SMTP fallback |
| `SUPPLIER_WEBHOOK_SECRET` | Shared HMAC secret for supplier confirmation callbacks |
| `CRON_SECRET` | Bearer token for `/api/cron/stock-check` |
| `PO_CEILING_ETB` | Spend ceiling per order |
| `MAX_COVER_DAYS` | Maximum days of cover the agent may order |
| `SAFETY_STOCK_DAYS` | Safety buffer added to lead time |
| `REVIEW_WINDOW_DAYS` | Target cover after delivery |
| `NEXT_PUBLIC_API_URL` | API base URL used by the browser |

`MAIL_TO_OVERRIDE` is intentionally set during the demo. Resend's shared sender
only delivers to the account owner, so supplier mail is redirected to the owner
inbox. The email preview in the UI shows both the intended supplier address and
the real delivery address.

## API

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/health` | Liveness plus integration configuration |
| `GET` | `/api/inventory` | All SKUs with computed cover and risk |
| `GET` | `/api/inventory/:sku` | One SKU |
| `POST` | `/api/agent/run` | Scan and draft purchase orders |
| `GET` | `/api/agent/runs` | Recent runs |
| `GET` | `/api/agent/runs/:runId` | One run and its purchase orders |
| `GET` | `/api/purchase-orders` | Purchase orders, filterable by status |
| `GET` | `/api/purchase-orders/:poId` | One purchase order |
| `GET` | `/api/purchase-orders/:poId/email` | The exact email approval will send |
| `POST` | `/api/purchase-orders/:poId/approve` | Approve, send and book follow-up |
| `POST` | `/api/purchase-orders/:poId/reject` | Reject with a reason |
| `POST` | `/api/cron/stock-check` | Scheduled scan, bearer secret |
| `GET` | `/api/settings` | Effective guardrails and routing |
| `GET` | `/api/procurement/skus/:sku/plan` | Full forecast, sourcing, budget and trace for one SKU |
| `POST` | `/api/procurement/simulate` | Read-only demand, delay and budget what-if |
| `GET` | `/api/procurement/analytics` | Spend, budgets, supplier scorecards and run health |
| `GET` | `/api/procurement/exceptions` | At-risk lines no quote can deliver before stockout |
| `GET` | `/api/procurement/budgets` | Category budgets |
| `POST` | `/api/procurement/budget-check` | Allocate proposed lines against a category cap |
| `GET` | `/api/procurement/memory` | Active learning-loop adjustments |
| `GET` | `/api/procurement/supplier-baskets` | Pending drafts grouped by supplier |
| `POST` | `/api/procurement/supplier-baskets/:supplierId/approve` | Approve a supplier basket |
| `GET` | `/api/procurement/traces/:poId` | Decision trace stored with an order |
| `POST` | `/api/procurement/supplier-confirmation` | Signed supplier callback |

`POST /api/agent/run` accepts `{ "dryRun": true }` to compute drafts without
writing to the sheet.

Send a signed supplier callback for a demo or a manual test:

```bash
node scripts/send-confirmation.cjs <poId> <supplierId> <confirmedQty> "reason"
```

The script reads `SUPPLIER_WEBHOOK_SECRET` and posts HMAC-SHA256 over the
timestamp and raw body. A full quantity moves the order to `confirmed`; a short
fill moves it to `partially_confirmed`, stores the confirmed quantity and flags
the balance for a re-plan. A duplicate callback is a no-op.

## Deploy

### API on Render Free

1. New Web Service from the repo, root directory `api`.
2. Build command `npm ci && npm run build`.
3. Start command `node dist/main.js`.
4. Add the API environment variables.
5. Add the service account JSON as a secret file at
   `/etc/secrets/service-account.json` and set
   `GOOGLE_SERVICE_ACCOUNT_FILE=/etc/secrets/service-account.json`.
6. Set `WEB_ORIGIN` to the Vercel URL.

### Web on Vercel Hobby

1. Import the repo, root directory `web`.
2. Framework preset Next.js.
3. Set `NEXT_PUBLIC_API_URL` to the Render URL.
4. Deploy.

### Scheduled scan

In the GitHub repo add two Actions secrets:

- `API_BASE_URL`, for example `https://restock-agent-api.onrender.com`
- `CRON_SECRET`, the same value as the API

[`cron.yml`](.github/workflows/cron.yml) calls the endpoint daily at 03:00 UTC.
It can also be triggered manually with **Run workflow**.

## Tests

```bash
cd api
npm test
```

140 unit tests cover the forecast engine, supplier hard filters and scoring,
bounded splits, the budget allocator, guardrail order, the full decision
pipeline, the scenario simulator, HMAC verification and the webhook state
machine, the learning loop, analytics (including forecast backtesting),
manager digests, risk classification, the Sheets read retry, cache
invalidation after a demo reset, admin sessions, roles, soft delete and CSRF
checks, and the master-data whitelist, ranges, references and soft deletes.

A read-only pre-flight check for a running local stack. It never approves,
rejects or sends anything, so it is safe to run between takes:

```bash
node scripts/smoke-check.cjs
```

It verifies the integrations, the catalogue, the draft invariants (one draft per
SKU, quantity inside the PO ceiling, a stored decision trace, an email greeting
that names the right supplier), run detail, the control-tower surfaces and the
demo tools. Exit code 0 means the demo state is clean.

## Demo tools (local only)

`http://localhost:3000/demo-tools` is a presenter aid, not part of the product
workflow. It is hidden from the main navigation, linked only from Settings, and
gated by `DEMO_TOOLS` (on by default in the local build; set it to `false` and
the two actions return 404 while the page reports itself disabled).

It holds exactly two actions:

- **Supplier confirmation.** Lists orders in `sent` status, then signs the same
  payload a supplier portal would send - HMAC-SHA256 over `timestamp.rawBody` -
  and posts it to the real `POST /api/procurement/supplier-confirmation`. The
  signature check, the five-minute window, the state machine and the short-fill
  outcome all run for real. Only the sender is a button instead of a supplier.
- **Reset demo data.** Runs the same `scripts/seed-sheet.cjs` as the terminal
  path and leaves the Sheet at the seed state. It wipes purchase orders, runs
  and the activity log. It sends no email.

Why it exists: the demo is click-only, so no step may need a terminal. The
confirmation would otherwise require `send-confirmation.cjs`.

What it is not: a product feature, a test bypass, or a way around approval. It
cannot draft, approve, reject or edit an order, and it cannot change a quantity.
Every state it produces goes through the same code path as the real thing.

This also explains why demo QA keeps returning to it. Verifying an approval or a
confirmation consumes the state the guide expects, so the loop is reset -> scan ->
approve one -> confirm -> reset. That is rehearsal bookkeeping, not part of the
take.

## Admin panel (extension, not in the approved v2.4 scope)

`http://localhost:3000/admin` manages who can use the control tower. It is an
extension added after the approved design, on the `feat/admin-panel` branch. The
eight v2.4 capabilities do not depend on it.

**Accounts and sessions are not stored in the Google Sheet.** They live in
SQLite, in one file on the `admin_data` Docker volume
(`/app/data/admin.db`). The Sheet is a shared document a human can edit by hand,
so it is the wrong place for credentials and session tokens. SQLite gives the
things the Sheet cannot: transactions, unique constraints, foreign keys, and a
file you can back up or delete.

First run: open `/admin`, and the only account you can create is the first admin.
Every later account is created from that screen. There is no public sign-up.

| Role | Can do |
|---|---|
| `admin` | Everything below, plus accounts, roles and the audit trail |
| `manager` | Approve, reject and confirm orders |
| `viewer` | Read-only |

What the screen does:

- **Create an account** - name, email, temporary password, role.
- **Change a role** - from the table, one click.
- **Reset a password** - the old hash is replaced, existing sessions are not
  touched unless the account is disabled.
- **Disable an account (soft delete)** - `active = 0`, every session for that
  user is deleted, and the row stays so the audit trail keeps its actor. Nothing
  is hard-deleted. Re-enable restores access.
- **Audit trail** - newest first: `user.setup`, `auth.login`, `auth.login_failed`,
  `auth.logout`, `user.create`, `user.update`.

How it is protected:

- Passwords are hashed with **scrypt** from Node's standard library
  (`N=16384, r=8, p=1`, 16-byte salt), stored as `scrypt$N$r$p$salt$hash`.
  Comparison is constant-time.
- The session is a random 32-byte token in an **HttpOnly, SameSite=Lax cookie**
  with a 7-day expiry. Only its SHA-256 hash is stored, so a stolen database file
  does not hand over live sessions.
- Every write needs a **`x-requested-with: StockPilot` header**, which a
  cross-site HTML form cannot set, plus an **Origin allow-list**. Reads do not.
- Five failed sign-ins per email in 15 minutes returns **429**, and a failed
  lookup still pays for a scrypt run so a wrong email is not faster than a wrong
  password.
- **The last active admin cannot be demoted or disabled.**

What it deliberately does not do: there is no compose-an-email screen and no
purchase-order editor. The purchase order stays agent-drafted, and the quantity
stays owned by the guardrails, because a free-text quantity would let a user
bypass the ceiling and the cover cap.

## Master data (`/admin/catalog`)

The four things a person legitimately has to change live behind one screen:
products, suppliers, supplier quotes and budgets. It is one page driven by a
schema, so a field that is not declared cannot be written at all.

| Entity | Create | Edit | Delete |
|---|---|---|---|
| Products | yes | stock, cost, price, lead time, supplier | soft: `status = archived` |
| Suppliers | yes, id auto (`SUP-11`) | contact, terms, MOQ, active | soft: `active = false` |
| Quotes | yes, id auto (`Q-0045`) | cost, freight, lead time, capacity, validity, supplier/SKU mapping | soft: expires the quote |
| Budgets | yes | amount, alert threshold, owner | none, by design |

Every write is validated server-side before it reaches the Sheet:

- **Whitelist.** A field the engines own - `status`, `gross_margin_pct`,
  `on_time_rate`, `rating`, `landed_cost_etb`, `avg_daily_sales_*`, `on_order` -
  is rejected with a 400, not silently dropped. Derived values are recomputed
  from the writable ones (`gross_margin_pct`, `landed_cost_etb`).
- **Types and ranges.** Whole numbers stay whole, money has at most two
  decimals, percentages stay 1-100, dates and `YYYY-MM` periods are checked, and
  every number has a floor and a ceiling.
- **References.** A product must point at a supplier that exists, and a quote at
  a real supplier and a real SKU. A dangling id is refused.
- **Identity is immutable.** A product's `sku`, a budget's `category` + `period`,
  and the generated `quote_id` and supplier id cannot be rewritten after
  creation. A product's default supplier and a quote's supplier/SKU are
  references, and stay editable.
- **Soft delete only.** Nothing is removed. An archived product drops out of the
  scan (`listInventory` filters it), an inactive supplier is skipped by sourcing,
  and an expired quote is already excluded by the sourcing engine. Every one of
  those states is reversible from the same screen.
- **Audit.** Each change appends a row to the Sheet's `activity_log` with the
  admin's email and a before/after summary, so the trail sits next to the
  procurement events it explains.

Two deliberate refusals. A budget has no delete, because deleting a cap would
silently remove a guardrail; set the amount to zero instead, which blocks new
orders and keeps the period's history. And a purchase order is not editable
here at all, for the reason above.

Local caveat: the cookie is `Secure=false` because the demo runs on
`http://localhost`. That must flip behind HTTPS before any public deployment.
`docker compose down -v` deletes the volume and every account with it; a normal
rebuild keeps them.

## Project structure

```
api/
  src/
    domain/          forecast, sourcing, budget, decision, trace, webhook,
                     learning, scenario, analytics, guardrails and types
    sheets/          Google Sheets client with a short read cache
    inventory/       inventory and supplier repository, risk views
    gemini/          REST client, prompt, JSON parsing, retry and fallback
    agent/           orchestrator, run records, dual-model narrative
    procurement/     control tower, plans, simulator, analytics, webhook
    purchase-orders/ drafts, items, approval, rejection, email preview
    mailer/          Resend and SMTP adapters
    calendar/        delivery follow-up events
    activity/        append-only audit log
    cron/            bearer-guarded scheduled entry point
    admin/           SQLite accounts, sessions, roles and audit
    catalog/         validated master-data writes: products, suppliers,
                     quotes and budgets
  openapi.yaml       contract used to generate web types
web/
  app/               dashboard, control tower, review, orders, simulator,
                     runs, settings, demo tools, admin
  components/        shell, badges, modals, trace panel, run button, UI primitives
  lib/               API client, admin client, generated schema, formatters, hooks
seed/                source-of-truth CSV headers and demo rows
scripts/             sheet seeder and signed webhook sender
forecast-service/    optional read-only Python forecast sidecar
```

## Optional Python forecast sidecar

The forecast that drives plans lives in TypeScript and stays the source of
truth. An optional, read-only Python service computes the same shape for
comparison, and the API silently falls back to TypeScript on any error.

- `forecast-service/` - FastAPI with pure-stdlib math, no Sheets, mail or
  calendar access.
- `POST /api/forecast` - additive endpoint that returns
  `source: "python" | "typescript"` plus a `fallbackReason` when a configured
  sidecar failed.
- Disabled by default. Enable it with `FORECAST_SIDECAR_URL`:

```powershell
$env:FORECAST_SIDECAR_URL="http://forecast:8001"
docker compose --profile forecast up -d --build
```

> The solution design mentions port 8000 for the sidecar. The build uses 8001
> to stay clear of other local services; the API port and the Docker mapping
> are unchanged.

- One command to prove it works and return to the safe default. It runs the same
  in PowerShell, cmd, Git Bash and the VS Code terminal:

```powershell
node scripts/forecast-check.cjs
```

  The script checks Docker, starts the sidecar, waits for both services, sends
  one forecast request, prints which engine answered, then stops the sidecar
  again. Add `--keep-on` to leave it running, or `--restore` to turn it off.
- The same check is clickable: **Settings > Forecast engine > Run check**. It
  reports whether the answer came from TypeScript or Python. It writes nothing.

Tests: `cd forecast-service; python -m unittest discover -s tests`.

## Known limitations

- The demo sheet holds 18 SKUs, not the 500 described in the design. The code
  has no row limit; the smaller set keeps the walkthrough readable.
- Google Sheets is the database. This is deliberate for the assignment, but a
  production build would move to Postgres or Firestore with the sheet as an
  import/export surface. A thirty-second read cache, warmed at startup, keeps
  the app inside the per-minute Sheets quota and makes a repeat page load
  instant; every write invalidates the tab, so the app never reads its own
  stale write.
- When no supplier can arrive before the projected stockout, the line is
  escalated rather than ordered. The control tower shows the fastest quote and
  its lateness; the manager decides whether to expedite or accept a short
  stockout.
- Supplier emails go to `MAIL_TO_OVERRIDE` because Resend's shared sender cannot
  deliver to arbitrary addresses. A verified domain removes the redirect.
- The cron endpoint runs on a single API instance. Idempotency is per run id, not
  a distributed lock.
- The learning loop is intentionally bounded: two matching rejection reasons,
  a capped adjustment and a 30-day expiry. It can reorder candidates, not bypass
  a hard filter.
