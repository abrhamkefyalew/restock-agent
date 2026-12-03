# AGENTS.md - working notes

## Scope

- Project: StockPilot, the procurement control tower for the Level 1 AI automation assignment.
- The 8 approved v2.4 features are the core scope.
- Local Docker is the target. Public deployment is out of scope until the user explicitly provides a server and asks for it.
- Do not commit secrets, `.env`, or generated PDFs.

## Optional, not required

### GitHub CI and scheduled cron

- Automatic tests run fully locally and do not need GitHub:
  - API: `cd api && npx jest --runInBand`
  - Forecast sidecar: `cd forecast-service && python -m unittest discover -s tests`
- The daily scan is optional. It can be triggered from the UI, or by calling
  `POST /api/cron/stock-check` with `Authorization: Bearer $CRON_SECRET`.
- GitHub Actions is only one possible scheduler. There is no workflow in this
  repo, and the local demo is complete without it.
- Revisit only if the user asks for hosted CI: add a GitHub Actions workflow
  for Jest plus Python tests, and optionally a scheduled workflow that calls
  the cron endpoint. Do not add public deployment config unless asked.

## Demo safety

- Never approve, reject, or send supplier email during UI QA unless the user
  explicitly asks for it.
- Keep the TypeScript forecast as the source of truth; the Python sidecar is
  optional and must silently fall back.
