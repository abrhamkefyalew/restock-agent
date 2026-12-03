# Demo video script

Target length: 8 to 9 minutes. Record at 1440p or 1080p, browser zoom 100%.

## Before recording

1. Seed the Sheet from the repo so the numbers match this script:
   `node scripts/seed-sheet.cjs`
2. Start the API from its build: `cd api && npm run start`.
   (`npm run start:dev` also works, but the first request is slower.)
3. Start the web from its build: `cd web && npm run start`.
4. Open `http://localhost:3000` and check the dashboard loads.
5. Close every tab that shows `.env`, API keys, the service account JSON, or the
   terminal history. Never show a secret on camera.
6. Put `SUPPLIER_WEBHOOK_SECRET` in `.env` (any long random string). The webhook
   demo will not work without it.
7. Have these tabs ready:
   - `http://localhost:3000/procurement` (control tower)
   - `http://localhost:3000/review` (review queue)
   - `http://localhost:3000/simulator` (scenario simulator)
8. Have VS Code open at the repo root with these files ready:
   - `api/src/domain/forecast.engine.ts`
   - `api/src/domain/sourcing.engine.ts`
   - `api/src/domain/budget.engine.ts`
   - `api/src/domain/decision.engine.ts`
   - `api/src/domain/trace.ts`
   - `api/src/domain/webhook.ts`
   - `api/src/domain/learning.ts`
   - `api/src/agent/agent.service.ts`
   - `web/app/review/page.tsx`
   - `api/openapi.yaml`

### Live scan caveat

The primary model (`gemini-3.8-flash`) is currently returning 503 high-demand,
so a live scan spends about 20 seconds on retries before the fallback model
completes. It also adds drafts, which changes the queue.

- **Recommended:** run the scan once before recording, keep that run as the
  evidence, and do not run another scan mid-recording.
- **Alternative:** run the live scan at the very end, after the approval demo,
  and stop recording while it finishes.

## 0:00 - The problem and the thesis

Show the dashboard.

> "This is StockPilot, a procurement decision system for an e-commerce warehouse.
> The old problem was not just how much to order. It was how much, from whom, at
> what landed cost and risk, and when to escalate."

Point at the four metrics and the priority queue.

> "The deterministic code decides whether a SKU needs attention. The model adds
> narrative and email copy, but never the quantity, the supplier, or the budget.
> That keeps the AI out of the part where a hallucination would be expensive."

## 0:45 - Control tower

Open `/procurement`.

> "This is the procurement control tower. Committed spend, savings against the
> single-supplier plan, pending approvals and short fills are on one row."

Point at **Category budgets**.

> "Each category has a hard budget. Critical lines are protected first. A line
> that does not fit is reduced to its safe-stock floor, deferred, or flagged for
> a written override. It is never silently overspent."

Point at **Escalations**, if the panel is visible.

> "Four critical lines cannot be sourced before their projected stockout. The
> system does not hide that or pretend an order solves it. It names the fastest
> quote and how many days late it would arrive, so the manager can expedite,
> accept a short stockout, or renegotiate."

Point at **Supplier baskets**.

> "Pending lines are grouped by supplier. A manager can approve a whole basket,
> after a confirmation step, and the app sends one email per line."
> and each approval still goes through the same idempotent path as a single
> click."

Point at **Supplier scorecards** and **Learning loop**.

> "Scorecards come from the order log: on-time delivery, fill rate and spend.
> The learning loop turns repeated rejection reasons into a capped, expiring
> supplier bias. Two objections are required, the adjustment is capped at 10%,
> and it decays after 30 days. Memory can nudge a ranking; it cannot override a
> hard filter."

## 1:45 - The scan and the decision trace

Open **Agent runs** and the latest run.

> "One scan read all 18 SKUs, flagged the at-risk set, and drafted orders. The
> run record stores the trigger, model, tokens, duration, savings and budget
> used."

Open the review queue and select a draft.

> "This is not one number with a paragraph attached. The draft carries its
> decision trace: the forecast, the hard supplier filters, the scoring, the
> guardrails, the category budget and the approval gate."

Scroll the **Decision trace** panel.

> "Demand is blended from the 7-day and 30-day averages, adjusted for weekday
> pattern and a damped trend. Safety stock comes from the service level and the
> residual volatility. Then the supplier comparison shows every quote that
> passed or failed the hard filters, with the reason."

Point at the supplier table.

> "A quote with missing freight is rejected, not treated as free freight. An
> expired quote is rejected. A supplier that cannot arrive before the stockout
> window is rejected. Only eligible quotes are scored on landed cost, lead time,
> reliability and MOQ."

If the selected draft is part of a split:

> "This line is split across two suppliers because the saving cleared the 4%
> threshold. The split is bounded to two suppliers and each line respects MOQ and
> pack size."

## 3:15 - Review and approve

Point at the **Guardrails** and **Category budget** sections of the trace.

> "Guardrails run in a fixed order: positive integer, MOQ, whole packs, maximum
> cover, then the per-order ceiling. The budget allocator runs across the whole
> category, so approving one line cannot starve a more critical one without
> saying so."

Show the email preview.

> "The email preview is generated from the stored draft, not from the browser.
> It shows the intended supplier address, the real delivery address, and the
> test-mode redirect. During the demo Resend's shared sender delivers to my own
> inbox, so I show that explicitly rather than pretending otherwise."

Click **Approve and send**, then confirm.

> "Approval is idempotent. A second click returns the existing sent state instead
> of sending twice. That wrote four things: the order status, the activity log,
> the supplier email, and a calendar event for the expected delivery."

Open **Purchase orders** and show the sent row.

> "The order now has approvedAt, sentAt, expectedDelivery, and an idempotency key
> of SKU, run and supplier."

## 4:30 - Scenario simulator

Open `/simulator`.

> "The simulator is the what-if surface. It re-runs the same forecast engine with
> a demand multiplier, a supplier delay and a budget cap. It is read-only: it
> cannot create or send a purchase order."

Set demand to 1.4x and delay to 7 days, then run.

> "Before ordering, the margin at risk under the scenario is this number. After
> the recommended order, this much margin is protected. The lines are ranked by
> exposure, and the plan is flagged if it exceeds the cap."

Point at the note.

> "An over-budget scenario is a request for an override, not an approved basket."

## 5:30 - Code walkthrough: the decision

Open `api/src/domain/forecast.engine.ts`.

> "Pure TypeScript. It blends 7-day and 30-day demand, learns weekday factors,
> damps the trend, measures residual sigma, and computes safety stock, reorder
> point, cover and stockout risk. The expected shortfall function is what the
> budget allocator uses for margin at risk."

Open `api/src/domain/sourcing.engine.ts`.

> "Hard filters run before scoring. The score is a weighted normalisation, with a
> bounded learning bias applied as a percentage on landed cost. The split logic
> only splits when the saving clears 4% and never exceeds two suppliers."

Open `api/src/domain/budget.engine.ts`.

> "The budget allocator protects critical lines, ranks the rest by margin
> protected per ETB, reduces before deferring, and returns requiresOverride when
> the protected plan still exceeds the cap."

Open `api/src/domain/decision.engine.ts` and `api/src/domain/trace.ts`.

> "One deterministic pipeline per SKU: forecast, risk, source, guardrail, trace.
> The trace is built from the same numbers the plan used, so the explanation
> cannot drift from the decision."

## 6:30 - Supplier confirmation, click-only

**What this page is.** `http://localhost:3000/demo-tools` is a local stand-in for
the supplier portal. It is hidden from the navigation, linked only from Settings,
and disabled with `DEMO_TOOLS=false`. It has two actions: sign and send a real
supplier confirmation, and reset the demo Sheet. It cannot draft, approve or
edit a purchase order, so it does not bypass the human gate. If asked on camera:
the supplier portal is simulated, the verification is not.

1. Open **Settings**, scroll to **Demo tools**, click **Open demo tools**.
2. Choose the sent order, keep a quantity below the ordered quantity, and click
   **Send supplier confirmation**.
3. Read the result box, then show the order on **Purchase orders** and the short
   fill on **Control tower**.

> "This page is a stand-in for the supplier portal. It signs the raw body with
> HMAC-SHA256 over the timestamp and the body, then calls the same public
> webhook. The API verifies the signature with a timing-safe compare, rejects a
> timestamp older than five minutes, and checks the state machine. A short fill
> moves the order to partially_confirmed, stores the confirmed quantity and
> flags the balance for a re-plan. A duplicate callback is a no-op."

If the page says demo tools are disabled, the fallback is the signed script:

```bash
node scripts/send-confirmation.cjs <poId> <supplierId> <confirmedQty> "only <confirmedQty> available"
```

## 7:15 - Tests, contract and close

Run `cd api && npm test` and show the summary.

> "The domain layer has 118 tests: forecast, sourcing, budget, guardrails, the
> decision pipeline, the scenario simulator, HMAC verification, the transition
> map, analytics backtesting, manager digests, the learning loop, the Sheets
> read retry and cache invalidation after a reset."

Open `api/openapi.yaml`.

> "The contract is generated from this document. The web types are generated from
> it, so a backend schema change breaks the frontend build instead of failing
> silently at runtime."

Close on the control tower.

> "The result is a closed procurement loop: detect, forecast, source, budget,
> review, send, confirm, learn, and audit. The AI writes the narrative and the
> email. The deterministic engines own the quantity, the supplier and the spend.
> The human keeps the final decision."

## Optional cut-downs if over time

- Skip the code walkthrough of `trace.ts`.
- Skip the webhook section.
- Skip the supplier scorecards table.
- Keep the decision trace, the budget explanation and the approval gate. They
  are the differentiators.

## Reset the demo state

This is the second use of the same page. Opening it once for the confirmation
and once for a reset is normal: the confirmation consumes the sent order, so a
retake starts by restoring the seed.

Click-only path:

1. Open `http://localhost:3000/demo-tools`, click **Reset demo data**, then
   **Confirm reset - this wipes data**.
2. Wait for **Reset finished** (it can take 1 to 2 minutes).
3. Click **Run agent** on the dashboard and approve one order if you need a sent
   order.
4. Send the confirmation from **Demo tools**.

Terminal alternative: `node scripts/seed-sheet.cjs`, then rescan.

Approval is idempotent and the confirmation webhook ignores duplicates, so a
double click during rehearsal does not send twice.
