"""Abhedya risk and optimizer service (FastAPI).

Endpoints
  GET  /health
  GET  /model/info            model version, features and tier cut-offs
  POST /score                 risk score + tier + plain-language reason per zone
  POST /optimize/shelters     shelter assignment (OR-Tools) + resource estimate

The Node API calls /score on a schedule and owns the alert workflow; this
service has no database access.
"""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from typing import Literal

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

from .features import FEATURES, TIER_CUTS, ZoneContext
from .model import MODEL_VERSION, warm_up
from .optimizer import PlanRequest, plan
from .scoring import score_zone

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    warm_up()  # load or train the per-hazard models once
    yield


app = FastAPI(
    title="Abhedya Risk Service",
    version="1.0.0",
    description="Hybrid flood/landslide/cyclone risk scoring (XGBoost + thresholds) and shelter optimisation (OR-Tools).",
    lifespan=lifespan,
)


class Overrides(BaseModel):
    rain_24h_mm: float | None = Field(default=None, ge=0)
    rain_48h_mm: float | None = Field(default=None, ge=0)
    rain_72h_mm: float | None = Field(default=None, ge=0)
    rain_forecast_24h_mm: float | None = Field(default=None, ge=0)
    river_level_m: float | None = Field(default=None, ge=0)
    river_trend_m_per_hr: float | None = None
    soil_moisture: float | None = Field(default=None, ge=0, le=1)
    wind_kmh: float | None = Field(default=None, ge=0)


class ZoneIn(BaseModel):
    zone_id: str
    hazard_type: Literal["FLOOD", "LANDSLIDE", "CYCLONE"]
    lat: float
    lng: float
    name: str = ""
    river_danger_level_m: float | None = None
    slope_deg: float | None = None
    overrides: Overrides | None = None


class ScoreRequest(BaseModel):
    zones: list[ZoneIn]
    use_live_weather: bool = True


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "risk", "model_version": MODEL_VERSION}


@app.get("/model/info")
def model_info() -> dict:
    return {
        "model_version": MODEL_VERSION,
        "features": FEATURES,
        "tiers": {tier: cut for tier, cut in TIER_CUTS},
        "training_data": "synthetic (physically motivated); replace with IMD/CWC/GSI history for production",
    }


@app.post("/score")
def score(req: ScoreRequest) -> dict:
    results = []
    for z in req.zones:
        ctx = ZoneContext(
            zone_id=z.zone_id,
            hazard_type=z.hazard_type,
            lat=z.lat,
            lng=z.lng,
            name=z.name,
            river_danger_level_m=z.river_danger_level_m,
            slope_deg=z.slope_deg,
        )
        overrides = {k: v for k, v in (z.overrides.model_dump() if z.overrides else {}).items() if v is not None}
        results.append(score_zone(ctx, overrides or None, req.use_live_weather))
    return {"model_version": MODEL_VERSION, "results": results}


@app.post("/optimize/shelters")
def optimize_shelters(req: PlanRequest) -> dict:
    if not req.households:
        raise HTTPException(status_code=400, detail="no households to place")
    try:
        return plan(req)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
