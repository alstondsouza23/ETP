from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from app.features import tier_for
from app.main import app
from app.model import predict, synthetic_dataset, threshold_floor
from app.weather import estimate_river, summarize_hourly

client = TestClient(app)

KORAMANGALA = {
    "zone_id": "z-a",
    "hazard_type": "FLOOD",
    "lat": 12.935,
    "lng": 77.624,
    "river_danger_level_m": 3.0,
    "slope_deg": 2.0,
}


def score_one(zone: dict, overrides: dict | None) -> dict:
    r = client.post("/score", json={"zones": [{**zone, "overrides": overrides}], "use_live_weather": False})
    assert r.status_code == 200, r.text
    return r.json()["results"][0]


def test_tier_cutoffs() -> None:
    assert tier_for(0.1) == "GREEN"
    assert tier_for(0.3) == "YELLOW"
    assert tier_for(0.55) == "ORANGE"
    assert tier_for(0.8) == "RED"


def test_demo_scenario_climbs_orange_then_red() -> None:
    orange = score_one(KORAMANGALA, {"rain_72h_mm": 150, "rain_24h_mm": 60, "river_level_m": 2.2})
    assert orange["tier"] == "ORANGE"
    assert orange["data_source"] == "SIMULATED"
    assert orange["reason"].startswith("72h rainfall 150 mm, river 0.8 m below danger mark")

    red = score_one(KORAMANGALA, {"rain_72h_mm": 210, "rain_24h_mm": 95, "river_level_m": 2.6, "river_trend_m_per_hr": 0.12})
    assert red["tier"] == "RED"
    assert red["reason"].startswith("72h rainfall 210 mm, river 0.4 m below danger mark, rising 0.12 m/h")
    assert len(red["drivers"]) == 3


def test_calm_weather_is_green_and_extreme_is_red_without_thresholds() -> None:
    calm = predict("FLOOD", {"rain_24h_mm": 2, "rain_48h_mm": 3, "rain_72h_mm": 5, "rain_forecast_24h_mm": 1,
                             "river_margin_m": 2.5, "river_trend_m_per_hr": 0, "soil_moisture": 0.15})
    assert calm["tier"] == "GREEN"
    extreme = predict("FLOOD", {"rain_24h_mm": 150, "rain_48h_mm": 260, "rain_72h_mm": 330, "rain_forecast_24h_mm": 120,
                                "river_margin_m": 1.5, "river_trend_m_per_hr": 0.2, "soil_moisture": 0.5})
    # The model alone (not only the rules) recognises a dangerous monsoon spell.
    assert extreme["model_score"] >= 0.7
    assert extreme["tier"] == "RED"


def test_hard_thresholds_floor_the_score() -> None:
    assert threshold_floor("FLOOD", {"river_margin_m": -0.2})[0] == 0.9
    assert threshold_floor("FLOOD", {"river_margin_m": 2.0, "rain_24h_mm": 210})[0] == 0.8
    assert threshold_floor("LANDSLIDE", {"slope_deg": 32, "rain_72h_mm": 180, "soil_moisture": 0.4})[0] == 0.8
    assert threshold_floor("CYCLONE", {"wind_kmh": 120})[0] == 0.95
    assert threshold_floor("CYCLONE", {"wind_kmh": 10})[0] == 0.0


def test_landslide_and_cyclone_zones() -> None:
    slope = {"zone_id": "z-d", "hazard_type": "LANDSLIDE", "lat": 13.37, "lng": 77.68, "slope_deg": 32}
    r = score_one(slope, {"rain_72h_mm": 190, "rain_24h_mm": 90, "soil_moisture": 0.42})
    assert r["tier"] == "RED"
    assert "slope 32 deg" in r["reason"]
    coast = {"zone_id": "z-c", "hazard_type": "CYCLONE", "lat": 19.8, "lng": 85.8}
    c = score_one(coast, {"wind_kmh": 95, "rain_24h_mm": 80})
    assert c["tier"] == "RED"
    assert "winds up to 95 km/h" in c["reason"]


def test_no_live_weather_falls_back_to_baseline() -> None:
    r = score_one(KORAMANGALA, None)
    assert r["data_source"] == "FALLBACK"
    assert r["tier"] == "GREEN"
    assert "live weather disabled" in r["reason"]


def test_open_meteo_summary_windows() -> None:
    now = datetime(2026, 7, 1, 12, tzinfo=timezone.utc)
    times = [(now - timedelta(hours=71) + timedelta(hours=i)).strftime("%Y-%m-%dT%H:%M") for i in range(96)]
    precip = [1.0] * 72 + [2.0] * 24  # 1 mm/h for the past 72 h, 2 mm/h ahead
    data = {"hourly": {"time": times, "precipitation": precip, "soil_moisture_0_to_1cm": [0.3] * 96, "wind_speed_10m": [12.0] * 96}}
    s = summarize_hourly(data, now=now)
    assert s["rain_24h_mm"] == 24.0
    assert s["rain_72h_mm"] == 72.0
    assert s["rain_forecast_24h_mm"] == 48.0
    assert s["soil_moisture"] == 0.3


def test_river_estimate_and_synthetic_data() -> None:
    level, trend = estimate_river(3.0, 200, 10)
    assert level == 2.2 and trend == 0.04
    assert estimate_river(None, 200, 10) == (None, 0.0)
    X, y = synthetic_dataset("FLOOD", n=2000)
    assert X.shape == (2000, 7)
    assert 0.05 < y.mean() < 0.6  # both classes present


def test_model_info() -> None:
    r = client.get("/model/info")
    assert r.status_code == 200
    assert "FLOOD" in r.json()["features"]
