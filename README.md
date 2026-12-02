# Restock Agent

An AI agent for the **E-Commerce Inventory & Supplier Restock Specialist** role.

It watches a 500-SKU catalogue, works out which items will run out before their
next delivery can arrive, drafts purchase orders, and emails suppliers once a
human approves. Nothing is sent without approval.

Two independent projects:

| Project | Stack | Deploy target |
|---|---|---|
| `web/` | Next.js 15, React 19, Tailwind | Vercel Hobby |
| `api/` | NestJS 11, TypeScript | Render Free |

The contract between them is [`api/openapi.yaml`](api/openapi.yaml).

## The loop

```
GitHub Actions cron (03:00 UTC)
        |
        v
POST /api/cron/stock-check        bearer secret
        |
        v
deterministic risk scan           days_of_cover = on_hand / avg_daily_sales_7d
        |                         at risk if days_of_cover < lead_time + safety_days
        v
Gemini                            quantity, priority, rationale, email copy
        |
        v
guardrails                        clamp to MOQ / pack size, <=90 days cover, PO ceiling
        |
        v
purchase_orders tab               status = pending_approval
        |
        v
human approves in the UI
        |
        v
Resend sends the supplier email + Calendar books the delivery follow-up
        |
        v
activity_log updated              idempotency key = (sku, run_id)
```

## Run it locally

```bash
cp .env.example .env      # fill in the values
docker compose up --build # web :3000, api :4000
```

Or without Docker:

```bash
cd api && npm install && npm run start:dev
cd web && npm install && npm run dev
```

## Sheets layout

Five tabs: `inventory`, `suppliers`, `purchase_orders`, `activity_log`, `runs`.
Seed CSVs are in [`seed/`](seed/).

## Status

Scaffold only. Endpoints, agent logic and UI are in progress.
