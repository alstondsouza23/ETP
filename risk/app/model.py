"""Hybrid risk model: gradient boosting (XGBoost) + hard rule thresholds.

Training data: no historical flood/landslide records ship with this repo, so
`train()` generates a synthetic dataset from physically motivated relationships
(rainfall accumulation, river margin to the danger mark, soil saturation,
slope, wind). Swap `synthetic_dataset()` for real IMD/CWC/GSI history to use
real data; the rest of the pipeline is unchanged.

The hard thresholds are a safety net: whatever the model says, conditions that
official guidance treats as dangerous (river at the danger mark, IMD
"extremely heavy" rain, severe cyclonic winds) floor the score.
"""

from __future__ import annotations

import threading
from pathlib import Path

import numpy as np
import xgboost as xgb

from .features import FEATURE_LABELS, FEATURES, HAZARDS, tier_for

MODEL_VERSION = "xgb-synth-v1"
MODEL_DIR = Path(__file__).resolve().parent.parent / "models"
_models: dict[str, xgb.Booster] = {}
_lock = threading.Lock()


# ---------------------------------------------------------------------------
# Synthetic training data
# ---------------------------------------------------------------------------
def _sigmoid(x: np.ndarray) -> np.ndarray:
    return 1.0 / (1.0 + np.exp(-x))


def _rainfall(rng: np.random.Generator, n: int) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    monsoon = rng.random(n) < 0.35
    rain72 = np.where(monsoon, rng.gamma(2.5, 75.0, n), rng.gamma(1.2, 25.0, n)).clip(0, 650)
    rain48 = rain72 * rng.uniform(0.6, 0.95, n)
    rain24 = rain48 * rng.uniform(0.35, 0.9, n)
    forecast = (rng.gamma(1.2, 22.0, n) + 0.4 * rain24 * rng.random(n)).clip(0, 400)
    return rain24, rain48, rain72, forecast


def synthetic_dataset(hazard: str, n: int = 8000, seed: int = 7) -> tuple[np.ndarray, np.ndarray]:
    rng = np.random.default_rng(seed + HAZARDS.index(hazard))
    rain24, rain48, rain72, forecast = _rainfall(rng, n)
    soil = (0.12 + 0.0012 * rain72 + rng.normal(0, 0.05, n)).clip(0.05, 0.55)

    if hazard == "FLOOD":
        margin = (2.0 - 0.006 * rain72 + rng.normal(0, 0.45, n)).clip(-1.5, 3.5)
        trend = (0.001 * rain24 + rng.normal(0, 0.03, n)).clip(-0.2, 0.6)
        latent = -4.0 + 0.010 * rain72 + 0.012 * rain24 + 0.010 * forecast - 1.8 * margin + 5.0 * trend + 4.0 * (soil - 0.3)
        X = np.column_stack([rain24, rain48, rain72, forecast, margin, trend, soil])
    elif hazard == "LANDSLIDE":
        slope = rng.uniform(0, 45, n)
        latent = -6.0 + 0.012 * rain72 + 0.015 * rain24 + 0.008 * forecast + 6.0 * (soil - 0.3) + 0.09 * slope
        X = np.column_stack([rain24, rain72, forecast, soil, slope])
    else:  # CYCLONE
        storm = rng.random(n) < 0.15
        wind = np.where(storm, rng.gamma(4.0, 20.0, n), rng.gamma(2.0, 8.0, n)).clip(0, 260)
        latent = -6.0 + 0.06 * wind + 0.008 * rain24 + 0.006 * forecast
        X = np.column_stack([wind, rain24, forecast])

    y = (rng.random(n) < _sigmoid(latent)).astype(int)
    return X.astype(np.float32), y


def train(hazard: str) -> xgb.Booster:
    X, y = synthetic_dataset(hazard)
    dtrain = xgb.DMatrix(X, label=y, feature_names=FEATURES[hazard])
    params = {
        "objective": "binary:logistic",
        "eval_metric": "logloss",
        "max_depth": 4,
        "eta": 0.08,
        "subsample": 0.9,
        "colsample_bytree": 0.9,
        "min_child_weight": 5,
        "seed": 7,
        "nthread": 2,
    }
    booster = xgb.train(params, dtrain, num_boost_round=160)
    MODEL_DIR.mkdir(parents=True, exist_ok=True)
    booster.save_model(MODEL_DIR / f"{hazard.lower()}.json")
    return booster


def get_model(hazard: str) -> xgb.Booster:
    with _lock:
        if hazard not in _models:
            path = MODEL_DIR / f"{hazard.lower()}.json"
            if path.exists():
                booster = xgb.Booster()
                booster.load_model(path)
                _models[hazard] = booster
            else:
                _models[hazard] = train(hazard)
        return _models[hazard]


def warm_up() -> None:
    for h in HAZARDS:
        get_model(h)


# ---------------------------------------------------------------------------
# Hard thresholds (safety net)
# ---------------------------------------------------------------------------
def threshold_floor(hazard: str, f: dict[str, float]) -> tuple[float, str | None]:
    """Minimum score implied by rule thresholds, with the rule that fired."""
    rules: list[tuple[float, str]] = []
    r24, r72 = f.get("rain_24h_mm", 0.0), f.get("rain_72h_mm", 0.0)
    if hazard == "FLOOD":
        m = f.get("river_margin_m", 99.0)
        if m <= 0:
            rules.append((0.9, "river at or above danger mark"))
        elif m <= 0.5:
            rules.append((0.8, "river within 0.5 m of danger mark"))
        elif m <= 1.0:
            rules.append((0.55, "river within 1 m of danger mark"))
        if r24 >= 204.5:
            rules.append((0.8, "IMD extremely heavy rain (24h >= 204.5 mm)"))
        elif r24 >= 115.6:
            rules.append((0.55, "IMD very heavy rain (24h >= 115.6 mm)"))
        if r72 >= 250:
            rules.append((0.8, "72h rainfall >= 250 mm"))
        elif r72 >= 150:
            rules.append((0.3, "72h rainfall >= 150 mm"))
    elif hazard == "LANDSLIDE":
        slope, soil = f.get("slope_deg", 0.0), f.get("soil_moisture", 0.0)
        if slope >= 25 and r72 >= 150 and soil >= 0.35:
            rules.append((0.8, "steep, saturated slope after heavy rain"))
        elif slope >= 20 and r24 >= 100:
            rules.append((0.55, "steep slope with very heavy 24h rain"))
        elif slope >= 20 and r72 >= 100:
            rules.append((0.3, "steep slope after sustained rain"))
    elif hazard == "CYCLONE":
        w = f.get("wind_kmh", 0.0)
        if w >= 118:
            rules.append((0.95, "severe cyclonic storm winds (>= 118 km/h)"))
        elif w >= 89:
            rules.append((0.8, "cyclonic storm winds (>= 89 km/h)"))
        elif w >= 62:
            rules.append((0.55, "deep depression winds (>= 62 km/h)"))
        elif w >= 40:
            rules.append((0.3, "strong winds (>= 40 km/h)"))
    if not rules:
        return 0.0, None
    return max(rules, key=lambda r: r[0])


# ---------------------------------------------------------------------------
# Explanation
# ---------------------------------------------------------------------------
def plain_reason(hazard: str, f: dict[str, float]) -> str:
    parts: list[str] = []
    r72 = f.get("rain_72h_mm", 0.0)
    if hazard in ("FLOOD", "LANDSLIDE"):
        parts.append(f"72h rainfall {round(r72)} mm")
    if hazard == "FLOOD" and "river_margin_m" in f and f.get("river_margin_m") is not None and f.get("has_river", 1):
        m = f["river_margin_m"]
        parts.append(f"river {abs(m):.1f} m above danger mark" if m < 0 else f"river {m:.1f} m below danger mark")
        if f.get("river_trend_m_per_hr", 0.0) >= 0.05:
            parts.append(f"rising {f['river_trend_m_per_hr']:.2f} m/h")
    if hazard == "LANDSLIDE":
        parts.append(f"slope {round(f.get('slope_deg', 0.0))} deg")
        if f.get("soil_moisture", 0.0) >= 0.35:
            parts.append(f"soil moisture {f['soil_moisture']:.2f} (saturated)")
    if hazard == "CYCLONE":
        parts.append(f"winds up to {round(f.get('wind_kmh', 0.0))} km/h")
    if f.get("rain_forecast_24h_mm", 0.0) >= 50:
        parts.append(f"{round(f['rain_forecast_24h_mm'])} mm more forecast in 24h")
    return ", ".join(parts)


def predict(hazard: str, f: dict[str, float]) -> dict:
    """Score one zone: model probability, threshold floor, tier, reason, drivers."""
    cols = FEATURES[hazard]
    x = np.array([[float(f.get(c, 0.0) or 0.0) for c in cols]], dtype=np.float32)
    booster = get_model(hazard)
    dm = xgb.DMatrix(x, feature_names=cols)
    model_score = float(booster.predict(dm)[0])
    contribs = booster.predict(dm, pred_contribs=True)[0][:-1]  # drop bias term
    drivers = sorted(
        ({"feature": FEATURE_LABELS.get(c, c), "contribution": round(float(v), 3)} for c, v in zip(cols, contribs)),
        key=lambda d: abs(d["contribution"]),
        reverse=True,
    )[:3]

    floor, rule = threshold_floor(hazard, f)
    score = round(max(model_score, floor), 3)
    reason = plain_reason(hazard, f)
    return {
        "score": score,
        "model_score": round(model_score, 3),
        "threshold_floor": floor,
        "threshold_rule": rule,
        "tier": tier_for(score),
        "reason": reason,
        "drivers": drivers,
    }
