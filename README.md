# Restock Agent

An AI agent for the **E-Commerce Inventory & Supplier Restock Specialist** role.

It watches an inventory sheet, works out which SKUs will run out before their
next delivery can arrive, drafts purchase orders, and sends the supplier email
only after a human approves. Every scan, decision and dispatch is written back to
Google Sheets.

Two independent projects:

| Project | Stack | Deploy target |
|---|---|---|
| `web/` | Next.js 15.5, React 19, Tailwind 3.4 | Vercel Hobby |
| `api/` | NestJS 11, TypeScript, Node 22 | Render Free |

The contract between them is [`api/openapi.yaml`](api/openapi.yaml). The web app
generates its types from that document with `openapi-typescript`.

## The loop

```
GitHub Actions cron (03:00 UTC)          manual "Run agent" in the UI
            |                                        |
            +----------------+-----------------------+
                             v
              POST /api/agent/run  (or /api/cron/stock-check + bearer secret)
                             |
                             v
              deterministic risk scan
              days_of_cover = on_hand / avg_daily_sales_7d
              at risk when cover < lead_time + safety_stock_days
                             |
                             v
              Gemini plans quantity, priority, rationale, email copy
              primary model, retry, then fallback model
                             |
                             v
              guardrails clamp the answer
              MOQ, pack size, maximum cover, PO spend ceiling
                             |
                             v
              purchase_orders tab, status = pending_approval
              idempotency key = (sku, run_id)
                             |
                             v
              human approves in the UI
                             |
              +--------------+--------------+
              v                             v
       Resend supplier email          Calendar delivery follow-up
                             |
                             v
              status = sent, activity_log updated
```

Nothing is sent from the scan itself. A scan only creates drafts.

## What the UI shows

- **Dashboard** - critical and at-risk counts, priority queue by days of cover,
  stock value, latest run, supplier exposure.
- **Review queue** - one draft at a time, with the guardrailed quantity, the
  agent's rationale and the exact supplier email that approval will send.
- **Purchase orders** - every draft and its state, filterable, with audit fields.
- **Agent runs** - scan history, model, token use, duration and the orders each
  run produced.
- **Settings** - effective guardrails, model routing, integration health and the
  scheduled scan configuration.

## The risk model

```
days_of_cover     = on_hand / avg_daily_sales_7d
critical          = cover < lead_time_days
at_risk           = cover < lead_time_days + safety_stock_days
target_cover      = lead_time_days + safety_stock_days + review_window_days
baseline_quantity = max(0, ceil(target_cover * avg_daily_sales_7d - on_hand))
```

The deterministic engine decides **whether** a SKU needs attention. Gemini only
decides **how much** and **why**, inside guardrails.

### Guardrails applied after the model answers

1. Quantity is a positive whole number.
2. Raised to the supplier MOQ.
3. Rounded up to a whole pack multiple.
4. Capped at `MAX_COVER_DAYS` of cover so the warehouse does not over-order.
5. Reduced to stay under `PO_CEILING_ETB`.
6. If even the MOQ breaks the ceiling, the draft is blocked and reported under
   `skipped` instead of being written.

Every adjustment is written into the order rationale, so the reviewer sees why
the number differs from the model's first answer.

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
- A Google Sheet with the five tabs below, shared with the service account as
  Editor
- A Google Calendar shared with the service account with "Make changes and see
  all event details"
- A Gemini API key (free tier)
- A Resend API key (free tier)

### Sheet tabs

| Tab | Columns |
|---|---|
| `inventory` | `sku, name, category, supplier_id, on_hand, avg_daily_sales_7d, lead_time_days, pack_size, moq, unit_cost_etb, reorder_point, status` |
| `suppliers` | `supplier_id, name, category, contact_email, lead_time_days, moq, payment_terms, rating` |
| `purchase_orders` | `po_id, run_id, sku, sku_name, supplier_id, supplier_name, quantity, unit_cost_etb, total_etb, status, priority, rationale, created_at, approved_at, sent_at, expected_delivery, idempotency_key, email_subject, email_body` |
| `runs` | `run_id, started_at, finished_at, trigger, skus_scanned, skus_at_risk, pos_drafted, model, input_tokens, output_tokens, status, error` |
| `activity_log` | `timestamp, actor, action, entity, entity_id, detail` |

Seed data is in [`seed/`](seed/). The inventory seed has 18 SKUs and 6 suppliers.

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

`POST /api/agent/run` accepts `{ "dryRun": true }` to compute drafts without
writing to the sheet.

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

21 unit tests cover the risk engine and the guardrails, including MOQ, pack
rounding, cover caps, spend ceilings and blocked orders.

## Project structure

```
api/
  src/
    domain/          risk engine, guardrails, types, ids, email template
    sheets/          Google Sheets client
    inventory/       inventory and supplier repository, risk views
    gemini/          REST client, prompt, JSON parsing, retry and fallback
    agent/           orchestrator, run records, dual-model planning
    purchase-orders/ drafts, approval, rejection, email preview
    mailer/          Resend and SMTP adapters
    calendar/        delivery follow-up events
    activity/        append-only audit log
    cron/            bearer-guarded scheduled entry point
  openapi.yaml       contract used to generate web types
web/
  app/               dashboard, review, orders, runs, settings
  components/        shell, badges, modals, run button, UI primitives
  lib/               API client, generated schema, formatters, hooks
seed/                source-of-truth CSV headers and demo rows
scripts/             one-off connectivity checks
```

## Known limitations

- The demo sheet holds 18 SKUs, not the 500 described in the design. The code
  has no row limit; the smaller set keeps the walkthrough readable.
- Google Sheets is the database. This is deliberate for the assignment, but a
  production build would move to Postgres or Firestore with the sheet as an
  import/export surface.
- Supplier emails go to `MAIL_TO_OVERRIDE` because Resend's shared sender cannot
  deliver to arbitrary addresses. A verified domain removes the redirect.
- The cron endpoint runs on a single API instance. Idempotency is per run id, not
  a distributed lock.
