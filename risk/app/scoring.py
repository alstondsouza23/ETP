"""Build features for a zone (live weather or scenario overrides) and score it."""

from __future__ import annotations

import logging
from typing import Any

from .features import ZoneContext
from .model import predict
from .weather import estimate_river, fetch_open_meteo, summarize_hourly

log = logging.getLogger("risk")


def scenario_features(zone: ZoneContext, o: dict[str, float]) -> dict[str, Any]:
    """Deterministic features for a simulated scenario; missing values are derived from rainfall."""
    r72 = float(o.get("rain_72h_mm", 0.0))
    r48 = float(o.get("rain_48h_mm", r72 * 0.8))
    r24 = float(o.get("rain_24h_mm", r72 * 0.45))
    f: dict[str, Any] = {
        "rain_24h_mm": r24,
        "rain_48h_mm": r48,
        "rain_72h_mm": r72,
        "rain_forecast_24h_mm": float(o.get("rain_forecast_24h_mm", r24 * 0.5)),
        "soil_moisture": float(o.get("soil_moisture", min(0.5, 0.15 + 0.0012 * r72))),
        "wind_kmh": float(o.get("wind_kmh", 15.0)),
        "river_trend_m_per_hr": float(o.get("river_trend_m_per_hr", round(0.001 * r24, 3))),
    }
    river = o.get("river_level_m")
    if zone.river_danger_level_m is not None:
        if river is None:
            river, _ = estimate_river(zone.river_danger_level_m, r72, r24 / 4)
            f["river_level_source"] = "estimated from rainfall"
        else:
            f["river_level_source"] = "scenario"
        f["river_level_m"] = float(river)
    return f


def live_features(zone: ZoneContext) -> dict[str, Any]:
    data = fetch_open_meteo(zone.lat, zone.lng)
    s = summarize_hourly(data)
    f: dict[str, Any] = dict(s)
    if zone.river_danger_level_m is not None:
        level, trend = estimate_river(zone.river_danger_level_m, s["rain_72h_mm"], s["rain_last_6h_mm"])
        f["river_level_m"] = level
        f["river_trend_m_per_hr"] = trend
        f["river_level_source"] = "estimated from rainfall (no public CWC feed)"
    else:
        f["river_trend_m_per_hr"] = 0.0
    return f


def baseline_features() -> dict[str, Any]:
    return {
        "rain_24h_mm": 0.0,
        "rain_48h_mm": 0.0,
        "rain_72h_mm": 0.0,
        "rain_forecast_24h_mm": 0.0,
        "soil_moisture": 0.2,
        "wind_kmh": 0.0,
        "river_trend_m_per_hr": 0.0,
    }


def score_zone(zone: ZoneContext, overrides: dict[str, float] | None, use_live_weather: bool) -> dict[str, Any]:
    note = None
    if overrides:
        f, source = scenario_features(zone, overrides), "SIMULATED"
    elif use_live_weather:
        try:
            f, source = live_features(zone), "LIVE"
        except Exception as exc:  # network down, API change
            log.warning("live weather unavailable for %s: %s", zone.zone_id, exc)
            f, source, note = baseline_features(), "FALLBACK", "live weather unavailable"
    else:
        f, source, note = baseline_features(), "FALLBACK", "live weather disabled"

    # Derived model inputs
    if zone.river_danger_level_m is not None and f.get("river_level_m") is not None:
        f["river_margin_m"] = round(float(zone.river_danger_level_m) - float(f["river_level_m"]), 2)
        f["has_river"] = 1
    else:
        f["river_margin_m"] = 2.0  # no river gauge: assume a safe margin
        f["has_river"] = 0
    f["slope_deg"] = float(zone.slope_deg or 0.0)
    f["river_danger_level_m"] = zone.river_danger_level_m

    result = predict(zone.hazard_type, f)
    reason = result["reason"] + (f" ({note})" if note else "")
    if result["threshold_rule"] and result["threshold_floor"] > result["model_score"]:
        reason += f"; rule: {result['threshold_rule']}"
    return {
        "zone_id": zone.zone_id,
        "hazard_type": zone.hazard_type,
        "score": result["score"],
        "tier": result["tier"],
        "reason": reason,
        "features": {k: v for k, v in f.items() if k != "has_river"}
        | {"model_score": result["model_score"], "threshold_floor": result["threshold_floor"]},
        "data_source": source,
        "drivers": result["drivers"],
    }
