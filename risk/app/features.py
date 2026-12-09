"""Feature definitions shared by training, scoring and explanations."""

from __future__ import annotations

from dataclasses import dataclass

HAZARDS = ("FLOOD", "LANDSLIDE", "CYCLONE")

# Model input columns per hazard (order matters for the booster).
FEATURES: dict[str, list[str]] = {
    "FLOOD": [
        "rain_24h_mm",
        "rain_48h_mm",
        "rain_72h_mm",
        "rain_forecast_24h_mm",
        "river_margin_m",
        "river_trend_m_per_hr",
        "soil_moisture",
    ],
    "LANDSLIDE": [
        "rain_24h_mm",
        "rain_72h_mm",
        "rain_forecast_24h_mm",
        "soil_moisture",
        "slope_deg",
    ],
    "CYCLONE": [
        "wind_kmh",
        "rain_24h_mm",
        "rain_forecast_24h_mm",
    ],
}

FEATURE_LABELS = {
    "rain_24h_mm": "24h rainfall",
    "rain_48h_mm": "48h rainfall",
    "rain_72h_mm": "72h rainfall",
    "rain_forecast_24h_mm": "forecast rain (next 24h)",
    "river_margin_m": "river level vs danger mark",
    "river_trend_m_per_hr": "river trend",
    "soil_moisture": "soil moisture",
    "slope_deg": "slope",
    "wind_kmh": "wind speed",
}

# Risk tiers by score.
TIER_CUTS = (("RED", 0.8), ("ORANGE", 0.55), ("YELLOW", 0.3))


def tier_for(score: float) -> str:
    for tier, cut in TIER_CUTS:
        if score >= cut:
            return tier
    return "GREEN"


@dataclass
class ZoneContext:
    zone_id: str
    hazard_type: str
    lat: float
    lng: float
    name: str = ""
    river_danger_level_m: float | None = None
    slope_deg: float | None = None
