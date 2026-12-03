# StockPilot forecast sidecar

Optional, read-only Python service that computes demand forecasts over HTTP.

- The NestJS API remains the source of truth. It calls this service only when
  `FORECAST_SIDECAR_URL` is set, with a hard timeout, and silently falls back
  to the TypeScript engine on any error.
- This service never writes to Sheets, email, or the calendar.
- It is isolated behind the `forecast` Docker Compose profile, so the default
  demo stack is unchanged.

## Run locally

```powershell
cd forecast-service
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python -m unittest discover -s tests
uvicorn app.main:app --host 0.0.0.0 --port 8001
```

Then check `http://localhost:8001/health` and `POST http://localhost:8001/forecast`.

## Run with Docker Compose

```powershell
$env:FORECAST_SIDECAR_URL="http://forecast:8001"
docker compose --profile forecast up -d --build
```

Without `FORECAST_SIDECAR_URL` the API uses the TypeScript forecast only, which
is the safe default.

## Contract

`POST /forecast` accepts the same inputs as the TypeScript engine and returns
`{ "source": "python", "forecast": { ... } }` with the shared `Forecast` shape.
