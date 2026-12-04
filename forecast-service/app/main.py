"""StockPilot forecast sidecar.

Read-only HTTP wrapper around the pure forecast math. It never writes to
Sheets, mail, or the calendar, and the NestJS API treats it as optional.
"""

from fastapi import FastAPI
from pydantic import BaseModel, Field

from .forecast import forecast

app = FastAPI(title="StockPilot forecast sidecar", version="0.1.0")


class DemandPoint(BaseModel):
    sku: str = ""
    date: str
    unitsSold: float = 0
    promotionFlag: bool = False


class ForecastRequest(BaseModel):
    sku: str
    avgDailySales7d: float = Field(ge=0)
    avgDailySales30d: float | None = Field(default=None, ge=0)
    onHand: float = Field(default=0, ge=0)
    onOrder: float = Field(default=0, ge=0)
    leadTimeDays: int = Field(ge=1, le=365)
    history: list[DemandPoint] = Field(default_factory=list)
    promotionLift: float = 0
    serviceLevelZ: float = 1.65
    sigmaFloorPct: float = 0.15
    maxCoverDays: float = 90
    trendDamping: float = 0.5


@app.get("/health")
def health() -> dict:
    return {"status": "ok", "service": "forecast-sidecar"}


@app.post("/forecast")
def run(request: ForecastRequest) -> dict:
    return {"source": "python", "forecast": forecast(request.model_dump())}
