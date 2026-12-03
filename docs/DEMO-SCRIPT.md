# Demo video script

Target length: 6 to 8 minutes. Record at 1440p or 1080p, browser zoom 100%.

## Before recording

1. Start the API from its build: `cd api && npm run start`
   (`npm run start:dev` also works, but the first request is slower.)
2. Start the web from its build: `cd web && npm run start`
   (`npm run dev` also works; the production build avoids the first-compile pause.)
3. Open `http://localhost:3000` and check the dashboard loads.
4. Close every tab that shows `.env`, API keys, the service account JSON, or the
   terminal history. Never show a secret on camera.
5. Have a second tab open at `http://localhost:3000/review`.
6. Have VS Code open at the repo root with these files ready:
   - `api/src/domain/risk.engine.ts`
   - `api/src/domain/guardrails.ts`
   - `api/src/agent/agent.service.ts`
   - `api/src/gemini/gemini.service.ts`
   - `api/src/purchase-orders/purchase-orders.service.ts`
   - `web/app/review/page.tsx`
   - `api/openapi.yaml`
7. Confirm the demo state: 11 purchase orders total - 8 pending, 2 sent, 1
   rejected - and 1 recorded run. The dashboard should show 8 critical and 3 at
   risk. If the counts are different, see "Reset the demo state" at the end.

### Live scan caveat

The primary model (`gemini-3.8-flash`) is currently returning 503 high-demand,
so a live scan spends about 20 seconds on retries before the fallback model
completes. It also creates 11 new drafts, which doubles the queue. Pick one:

- **Recommended:** skip the live scan and use the existing run detail as the
  scan evidence. The recording stays tight and the queue stays clean.
- **Alternative:** run the live scan at the very end, after the approval demo,
  and stop recording while it finishes. Do not run it before approving.

## 0:00 - What the problem is

Show the dashboard.

> "This is Restock Agent. It solves the restock problem for an e-commerce
> warehouse: deciding which SKUs will stock out before the next delivery, how much
> to order, and getting the purchase order to the supplier without a human
> rebuilding the same spreadsheet every morning."

Point at the four metrics and the priority queue.

> "The catalogue is in Google Sheets. Eight SKUs are critical, three are inside
> the safety window. The queue is sorted by days of cover, not by revenue."

## 0:35 - Why this role, why this design

> "I chose the E-Commerce Inventory and Supplier Restock Specialist role because
> the work is repetitive, high stakes and easy to measure. The design has one
> principle: the deterministic code decides whether a SKU needs attention. The
> model only decides how much and why. That keeps the AI out of the part where a
> hallucination would be expensive."

## 1:00 - The scan (live or recorded)

Open **Agent runs** and the latest run, `RUN-20261202-204347`.

> "This is one real scan. It read all 18 SKUs, flagged 11 at risk, and drafted 11
> purchase orders in 23 seconds using the fallback model. The run record stores
> the trigger, model, token counts, duration and every order it produced."

If you chose the live scan, click **Run agent** here instead, and explain while
it runs:

> "This calls the NestJS API. It reads the inventory and suppliers tabs, computes
> days of cover, selects the at-risk SKUs, and sends only those to Gemini. The
> primary model is rate-limited right now, so it retries and falls back."

When the review queue opens:

> "The scan produced drafts. Nothing has been sent. Each draft is pending
> approval."

Point at the numbers.

> "This SKU has 2.6 days of cover against a 5 day lead time. The baseline was 329
> units. The model proposed a quantity, and the spend ceiling clamped it to 312.
> The rationale records both the model's reasoning and the guardrail change, so
> the reviewer is not guessing why the number moved."

## 1:45 - Review and approve

Select the first draft. Scroll through:

- rationale
- expected delivery
- supplier
- email preview
- test-mode redirect notice

> "The email preview is generated from the stored draft, not from the browser. It
> shows the intended supplier address and the real delivery address. During the
> demo Resend's shared sender redirects mail to my own inbox, so I show that
> explicitly rather than pretending otherwise."

Click **Approve and send**. Point at the confirmation dialog.

> "Approval is idempotent. If I click twice, the API returns the existing sent
> state instead of sending twice."

Confirm. Then:

> "That wrote four things: the order status, the activity log, the supplier email
> through Resend, and a calendar event for the expected delivery date."

Open **Purchase orders**. Show the sent row, then open the order detail.

> "The order now has approvedAt, sentAt, expectedDelivery and an idempotency key
> of SKU plus run id."

## 3:00 - Code walkthrough: domain rules

Switch to `api/src/domain/risk.engine.ts`.

> "This is pure TypeScript, no framework, no API calls. Days of cover is on hand
> divided by average daily sales. Critical is below the lead time. At risk is
> below lead time plus safety stock. The baseline quantity targets lead time plus
> safety plus a 14 day review window."

Switch to `api/src/domain/guardrails.ts`.

> "The guardrails run after the model. They enforce a positive integer, the
> supplier MOQ, whole pack multiples, a maximum days of cover, and a spend
> ceiling. If even the MOQ breaks the ceiling, the order is blocked instead of
> written."

Switch to `api/package.json` test script or run `npm test` in the terminal. Show
the 21 passing tests.

## 4:00 - Code walkthrough: agent and model

Open `api/src/gemini/gemini.service.ts`.

> "Gemini is called through raw fetch, not an SDK, so the payload is explicit and
> there is no SDK version drift. The response is forced to JSON. Each model gets
> two attempts on retryable errors, then the code moves to the fallback model. If
> both fail, the agent continues with a deterministic plan, and the run record
> says so."

Open `api/src/agent/agent.service.ts`.

> "The orchestrator creates a run id, records the run in the runs tab, computes
> the at-risk set, plans, applies guardrails, and inserts drafts. It holds a
> single-run lock so two scans cannot overlap. It also reconciles email copy: the
> final quantity and delivery date are appended by the system, and model copy
> containing digits is discarded, so a clamped quantity cannot leave a stale
> number in the email."

## 5:15 - Code walkthrough: approval and side effects

Open `api/src/purchase-orders/purchase-orders.service.ts`.

> "Approve is the only path that sends. It checks the current status, writes
> approved, sends through the mailer adapter, writes sent, then books the calendar
> event. Calendar failure does not roll back a successful email. Every branch
> writes to the activity log."

Open `api/src/mailer/mailer.service.ts` briefly.

> "Resend is the default adapter. SMTP is a fallback behind the same interface, so
> swapping providers is an environment change, not a code change."

## 6:00 - Frontend and contract

Open `web/app/review/page.tsx`.

> "The web app is a separate Next.js project. It is a control surface only: it
> never talks to Google, Gemini or Resend. It calls the API."

Open `api/openapi.yaml`.

> "This is the contract. The web types are generated from it with
> openapi-typescript, so a backend schema change breaks the frontend build instead
> of failing silently at runtime."

Show the **Agent runs** page and open the latest run.

> "Every run is observable: model, tokens, duration, counts and the orders it
> produced. This is what makes the agent debuggable rather than a black box."

## 7:00 - Scheduler, deployment and close

Open `.github/workflows/cron.yml`.

> "GitHub Actions calls the cron endpoint at 03:00 UTC with a bearer secret. No
> billing account and no always-on worker. The scheduled path creates drafts, not
> sends, so the human gate is identical."

Show `docker-compose.yml` or the README deploy section.

> "The API and web are separate Docker targets and separate deployables: Render
> for the API, Vercel for the web. The service account key is mounted at runtime,
> never baked into the image."

Close on the dashboard.

> "The result is a working restock loop: detect, plan, clamp, review, send,
> follow up, and audit. The AI is useful, the guardrails are explicit, and the
> human keeps the final decision."

## Optional cut-downs if over time

- Skip the email preview scroll.
- Skip `web/app/review/page.tsx`.
- Skip the Docker section.
- Keep the guardrail and approval sections. They are the differentiators.

## Reset the demo state

Only needed if a rehearsal sends or rejects more orders than planned.

1. In the Sheet, clear rows 2 and below in `purchase_orders`, `runs` and
   `activity_log`. Keep the header row.
2. In the UI, click **Run agent** once and wait for the review queue.
3. Approve `PO-20261202-0001` and `PO-20261202-0002`.
4. Reject `PO-20261202-0011` with a reason.

The result is the 8 pending / 2 sent / 1 rejected state the script expects.
Approval is idempotent, so a double click during rehearsal does not send twice.

