"""Read-only demand forecast math for the StockPilot sidecar.

This mirrors the TypeScript engine closely enough that the two produce
comparable numbers. The TypeScript engine stays the source of truth: the API
falls back to it whenever this service is disabled, slow, or returns nonsense.
"""

from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone
from typing import Any, Iterable

DAY = timedelta(days=1)


def _clamp(value: float, low: float, high: float) -> float:
    return min(high, max(low, value))


def _mean(values: list[float]) -> float:
    return sum(values) / len(values) if values else 0.0


def _stddev(values: list[float]) -> float:
    if len(values) < 2:
        return 0.0
    avg = _mean(values)
    variance = sum((value - avg) ** 2 for value in values) / (len(values) - 1)
    return math.sqrt(max(0.0, variance))


def _slope(values: list[float]) -> float:
    size = len(values)
    if size < 2:
        return 0.0
    x_mean = (size - 1) / 2
    y_mean = _mean(values)
    numerator = sum((i - x_mean) * (value - y_mean) for i, value in enumerate(values))
    denominator = sum((i - x_mean) ** 2 for i in range(size))
    return 0.0 if denominator == 0 else numerator / denominator


def _parse_date(value: Any) -> datetime:
    key = str(value or "")[:10]
    try:
        return datetime.strptime(key, "%Y-%m-%d").replace(tzinfo=timezone.utc)
    except ValueError:
        return datetime.now(timezone.utc)


def _weekday(value: datetime) -> int:
    # Sunday = 0, matching JavaScript Date.getUTCDay().
    return (value.weekday() + 1) % 7


def _daily_totals(history: Iterable[dict]) -> list[dict]:
    by_date: dict[str, dict] = {}
    for point in history:
        if not point:
            continue
        key = str(point.get("date") or "")[:10]
        if len(key) != 10:
            continue
        current = by_date.setdefault(key, {"units": 0.0, "promotion": False})
        units = point.get("unitsSold")
        if isinstance(units, (int, float)) and math.isfinite(units):
            current["units"] += float(units)
        current["promotion"] = current["promotion"] or bool(point.get("promotionFlag"))
    return [{"date": key, **value} for key, value in sorted(by_date.items())]


def _weekday_factors(history: Iterable[dict]) -> list[float]:
    daily = _daily_totals(history)[-56:]
    if len(daily) < 7:
        return [1.0] * 7

    sums = [0.0] * 7
    counts = [0] * 7
    for day in daily:
        weekday = _weekday(_parse_date(day["date"]))
        sums[weekday] += day["units"]
        counts[weekday] += 1

    overall = _mean([day["units"] for day in daily])
    if overall <= 0:
        return [1.0] * 7

    return [
        _clamp(sums[index] / counts[index] / overall, 0.5, 1.5) if counts[index] else 1.0
        for index in range(7)
    ]


def _round1(value: float) -> float:
    return round(value, 1)


def _round2(value: float) -> float:
    return round(value, 2)


def forecast(payload: dict) -> dict:
    now = datetime.now(timezone.utc)
    lead_time_days = max(1, round(payload.get("leadTimeDays") or 1))
    z = float(payload.get("serviceLevelZ") or 1.65)
    sigma_floor_pct = float(payload.get("sigmaFloorPct") or 0.15)
    max_cover_days = float(payload.get("maxCoverDays") or 90)
    damping = float(payload.get("trendDamping") or 0.5)
    history = payload.get("history") or []

    avg7 = max(0.0, float(payload.get("avgDailySales7d") or 0))
    raw_avg30 = payload.get("avgDailySales30d")
    avg30 = max(0.0, float(raw_avg30 if raw_avg30 is not None else avg7))
    promotion = 1 + max(0.0, float(payload.get("promotionLift") or 0))
    base = (0.6 * avg7 + 0.4 * avg30) * promotion

    factors = _weekday_factors(history)
    daily = _daily_totals(history)[-28:]
    damped_slope = _slope([day["units"] for day in daily]) * damping

    residuals = []
    for index, day in enumerate(daily):
        weekday = _weekday(_parse_date(day["date"]))
        fitted = base * factors[weekday] + damped_slope * index
        residuals.append(day["units"] - fitted)
    sigma = max(_stddev(residuals), base * sigma_floor_pct)

    horizon: list[float] = []
    for step in range(1, lead_time_days + 1):
        weekday = _weekday(now + step * DAY)
        raw = base * factors[weekday] + damped_slope * step
        horizon.append(_clamp(raw, 0, base * 2) if base > 0 else 0.0)

    lead_time_demand = sum(horizon)
    daily_demand = lead_time_demand / lead_time_days
    sigma_lead = sigma * math.sqrt(lead_time_days)
    safety_stock = z * sigma_lead
    reorder_point = lead_time_demand + safety_stock

    on_hand = max(0.0, float(payload.get("onHand") or 0))
    on_order = max(0.0, float(payload.get("onOrder") or 0))
    available = on_hand + on_order

    if sigma_lead <= 0:
        stockout_risk = 1.0 if available < lead_time_demand else 0.0
    else:
        z_score = (available - lead_time_demand) / sigma_lead
        stockout_risk = _clamp(1 - 0.5 * (1 + math.erf(z_score / math.sqrt(2))), 0, 1)

    if daily_demand > 0:
        raw_cover = on_hand / daily_demand
        days_of_cover = min(raw_cover, max_cover_days)
        projected_stockout = (now + timedelta(days=raw_cover)).date().isoformat()
    else:
        days_of_cover = max_cover_days
        projected_stockout = None

    return {
        "sku": str(payload.get("sku") or ""),
        "baseDailyDemand": _round2(base),
        "trendPerDay": _round2(damped_slope),
        "weekdayFactor": _round2(factors[_weekday(now)]),
        "dailyDemand": _round2(daily_demand),
        "sigma": _round2(sigma),
        "leadTimeDays": lead_time_days,
        "leadTimeDemand": _round2(lead_time_demand),
        "safetyStock": _round2(safety_stock),
        "reorderPoint": _round2(reorder_point),
        "daysOfCover": _round1(days_of_cover),
        "projectedStockout": projected_stockout,
        "stockoutRisk": _round2(stockout_risk),
        "serviceLevelZ": z,
        "confidenceBand": {
            "low": _round2(max(0.0, lead_time_demand - 1.96 * sigma_lead)),
            "high": _round2(lead_time_demand + 1.96 * sigma_lead),
        },
        "inputs": {
            "avgDailySales7d": avg7,
            "avgDailySales30d": avg30,
            "onHand": on_hand,
            "onOrder": on_order,
        },
    }
