"""Live weather inputs from Open-Meteo (free, no API key).

River gauge readings (CWC) have no public API, so river level is estimated
from recent rainfall unless a scenario override supplies it. The estimate is
labelled as such in the features.
"""

from __future__ import annotations

import time
from datetime import datetime, timezone
from typing import Any

import httpx

OPEN_METEO_URL = "https://api.open-meteo.com/v1/forecast"
CACHE_TTL_S = 600
_cache: dict[tuple[float, float], tuple[float, dict[str, Any]]] = {}


def fetch_open_meteo(lat: float, lng: float, timeout: float = 10.0) -> dict[str, Any]:
    key = (round(lat, 2), round(lng, 2))
    hit = _cache.get(key)
    if hit and time.time() - hit[0] < CACHE_TTL_S:
        return hit[1]
    params = {
        "latitude": lat,
        "longitude": lng,
        "hourly": "precipitation,soil_moisture_0_to_1cm,wind_speed_10m",
        "past_days": 3,
        "forecast_days": 2,
        "timezone": "UTC",
    }
    resp = httpx.get(OPEN_METEO_URL, params=params, timeout=timeout)
    resp.raise_for_status()
    data = resp.json()
    _cache[key] = (time.time(), data)
    return data


def _num(values: list[Any]) -> list[float]:
    return [float(v) if v is not None else 0.0 for v in values]


def summarize_hourly(data: dict[str, Any], now: datetime | None = None) -> dict[str, float]:
    """Turn an Open-Meteo hourly response into rainfall windows, soil and wind."""
    hourly = data.get("hourly", {})
    times = hourly.get("time", [])
    precip = _num(hourly.get("precipitation", []))
    soil = hourly.get("soil_moisture_0_to_1cm", [])
    wind = _num(hourly.get("wind_speed_10m", []))
    if not times:
        raise ValueError("Open-Meteo response has no hourly data")

    now = now or datetime.now(timezone.utc)
    stamps = [datetime.fromisoformat(t).replace(tzinfo=timezone.utc) for t in times]
    idx = max((i for i, t in enumerate(stamps) if t <= now), default=0)

    def past(hours: int) -> float:
        return round(sum(precip[max(0, idx - hours + 1) : idx + 1]), 1)

    future = precip[idx + 1 : idx + 25]
    soil_now = next((float(s) for s in reversed(soil[: idx + 1]) if s is not None), 0.2)
    wind_next = wind[idx : idx + 25] or [0.0]
    last6 = sum(precip[max(0, idx - 5) : idx + 1])
    return {
        "rain_24h_mm": past(24),
        "rain_48h_mm": past(48),
        "rain_72h_mm": past(72),
        "rain_forecast_24h_mm": round(sum(future), 1),
        "soil_moisture": round(soil_now, 3),
        "wind_kmh": round(max(wind_next), 1),
        "rain_last_6h_mm": round(last6, 1),
    }


def estimate_river(danger_level_m: float | None, rain_72h: float, rain_last_6h: float) -> tuple[float | None, float]:
    """Rough rainfall-driven stage estimate: base 2 m below danger, +6 mm stage per mm of 72h rain."""
    if danger_level_m is None:
        return None, 0.0
    base = max(0.0, danger_level_m - 2.0)
    level = min(danger_level_m + 1.5, base + 0.006 * rain_72h)
    trend = round(min(0.5, 0.004 * rain_last_6h), 3)
    return round(level, 2), trend
