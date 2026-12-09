"""Shelter assignment and resource planning.

Households are assigned whole (families stay together) to shelters with an
OR-Tools CP-SAT model:

  minimise   sum(distance x people)  +  penalties
  subject to shelter capacity, one shelter per household (or unassigned)

Penalties steer medical cases (diabetes, chronic illness, pregnancy, infants)
to shelters with a medic, insulin-dependent people to cold storage, and people
with mobility needs to shelters with road access. Leaving someone unassigned
costs far more than any detour, so it only happens when capacity runs out.

Distances are straight-line (haversine); road access is a shelter flag. A
greedy fallback is used if OR-Tools is unavailable.
"""

from __future__ import annotations

import math
from typing import Any

from pydantic import BaseModel, Field

UNASSIGNED_PENALTY = 10_000_000  # per person
NO_MEDIC_PENALTY = 60_000  # per medical-needs person
NO_COLD_PENALTY = 40_000  # per insulin-dependent person
NO_ROAD_PENALTY = 80_000  # per mobility-needs person


class HouseholdIn(BaseModel):
    id: str
    code: str = ""
    lat: float
    lng: float
    people: int = Field(ge=0)
    vulnerable: int = 0
    medical_needs: int = 0
    cold_storage_needs: int = 0
    mobility_needs: int = 0


class ShelterIn(BaseModel):
    id: str
    name: str
    lat: float
    lng: float
    capacity_remaining: int = Field(ge=0)
    capacity: int | None = None
    has_medic: bool = False
    has_cold_storage: bool = False
    road_access: bool = True


class PlanRequest(BaseModel):
    households: list[HouseholdIn]
    shelters: list[ShelterIn]
    needs: dict[str, int] = {}
    days: int = Field(default=3, ge=1, le=30)


def haversine_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6_371_000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def _cost(h: HouseholdIn, s: ShelterIn, dist: float) -> int:
    c = int(dist) * max(1, h.people)
    if h.medical_needs and not s.has_medic:
        c += NO_MEDIC_PENALTY * h.medical_needs
    if h.cold_storage_needs and not s.has_cold_storage:
        c += NO_COLD_PENALTY * h.cold_storage_needs
    if h.mobility_needs and not s.road_access:
        c += NO_ROAD_PENALTY * h.mobility_needs
    return c


def _solve_cp_sat(req: PlanRequest, dist: list[list[float]]) -> tuple[dict[int, int | None], str, str]:
    from ortools.sat.python import cp_model

    m = cp_model.CpModel()
    H, S = range(len(req.households)), range(len(req.shelters))
    x = {(h, s): m.NewBoolVar(f"x_{h}_{s}") for h in H for s in S}
    u = {h: m.NewBoolVar(f"u_{h}") for h in H}
    for h in H:
        m.AddExactlyOne([x[h, s] for s in S] + [u[h]])
    for s in S:
        m.Add(sum(req.households[h].people * x[h, s] for h in H) <= req.shelters[s].capacity_remaining)
    m.Minimize(
        sum(_cost(req.households[h], req.shelters[s], dist[h][s]) * x[h, s] for h in H for s in S)
        + sum(UNASSIGNED_PENALTY * max(1, req.households[h].people) * u[h] for h in H)
    )
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = 10.0
    solver.parameters.num_workers = 4
    status = solver.Solve(m)
    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        raise RuntimeError(f"CP-SAT returned {solver.StatusName(status)}")
    out: dict[int, int | None] = {}
    for h in H:
        out[h] = next((s for s in S if solver.Value(x[h, s])), None)
    return out, "ortools-cp-sat", solver.StatusName(status)


def _solve_greedy(req: PlanRequest, dist: list[list[float]]) -> tuple[dict[int, int | None], str, str]:
    remaining = [s.capacity_remaining for s in req.shelters]
    # Most vulnerable and largest households first
    order = sorted(
        range(len(req.households)),
        key=lambda h: (-(req.households[h].medical_needs + req.households[h].mobility_needs), -req.households[h].people),
    )
    out: dict[int, int | None] = {}
    for h in order:
        hh = req.households[h]
        choices = sorted(
            (s for s in range(len(req.shelters)) if remaining[s] >= hh.people),
            key=lambda s: _cost(hh, req.shelters[s], dist[h][s]),
        )
        if choices:
            out[h] = choices[0]
            remaining[choices[0]] -= hh.people
        else:
            out[h] = None
    return out, "greedy", "FEASIBLE"


def estimate_resources(needs: dict[str, int], people: int, days: int) -> list[dict[str, Any]]:
    """Registry-derived supply estimate (Sphere minimum standards)."""
    total = max(people, needs.get("total", 0))
    diabetes = needs.get("diabetes", 0)
    infants = needs.get("infants", 0)
    pregnant = needs.get("pregnant", 0)
    elderly = needs.get("elderly", 0)
    mobility = needs.get("mobility", 0) + needs.get("disability", 0)
    chronic = needs.get("chronic", 0)
    items: list[dict[str, Any]] = [
        {"item": "drinking water", "quantity": total * 3 * days, "unit": "litres", "reason": f"3 L per person per day for {total} people"},
        {"item": "total water (drinking, cooking, hygiene)", "quantity": total * 15 * days, "unit": "litres", "reason": "Sphere minimum 15 L per person per day"},
        {"item": "food rations (2,100 kcal)", "quantity": total * days, "unit": "person-days", "reason": f"{total} people x {days} days"},
        {"item": "blankets / sleeping mats", "quantity": total, "unit": "sets", "reason": "one per person"},
        {"item": "hygiene kits", "quantity": math.ceil(total / 5), "unit": "kits", "reason": "one per family of five"},
        {"item": "ORS sachets", "quantity": total * 2, "unit": "sachets", "reason": "diarrhoeal disease risk after floods"},
    ]
    if diabetes:
        items.append({"item": "insulin", "quantity": diabetes * 2 * days, "unit": "doses", "reason": f"{diabetes} people with diabetes in the registry"})
        items.append({"item": "cold storage (2-8 °C)", "quantity": 1 if diabetes else 0, "unit": "unit(s)", "reason": "insulin must stay refrigerated"})
        items.append({"item": "glucometer strips", "quantity": diabetes * 2 * days, "unit": "strips", "reason": "twice-daily testing"})
    if infants:
        items.append({"item": "infant kits (formula, nappies)", "quantity": infants * days, "unit": "kit-days", "reason": f"{infants} infants"})
    if pregnant:
        items.append({"item": "maternal health kits", "quantity": pregnant, "unit": "kits", "reason": f"{pregnant} pregnant women; keep a medic on call"})
    if elderly:
        items.append({"item": "senior care packs (BP meds, reading glasses, walkers)", "quantity": elderly, "unit": "packs", "reason": f"{elderly} elderly people"})
    if mobility:
        items.append({"item": "wheelchairs / stretchers", "quantity": mobility, "unit": "units", "reason": f"{mobility} people with mobility needs"})
    if chronic:
        items.append({"item": "chronic medication refills", "quantity": chronic * days, "unit": "person-days", "reason": f"{chronic} people with chronic illness"})
    return items


def plan(req: PlanRequest) -> dict[str, Any]:
    if not req.shelters:
        raise ValueError("no shelters available")
    dist = [[haversine_m(h.lat, h.lng, s.lat, s.lng) for s in req.shelters] for h in req.households]
    try:
        assign, solver, status = _solve_cp_sat(req, dist)
    except Exception:  # ortools missing or failed
        assign, solver, status = _solve_greedy(req, dist)

    assignments, unassigned = [], []
    summary = {
        s.id: {"shelter_id": s.id, "name": s.name, "people": 0, "vulnerable": 0, "medical": 0, "cold": 0, "mobility": 0, "households": 0}
        for s in req.shelters
    }
    for h, s in assign.items():
        hh = req.households[h]
        if s is None:
            unassigned.append({"household_id": hh.id, "code": hh.code, "people": hh.people})
            continue
        sh = req.shelters[s]
        assignments.append({
            "household_id": hh.id,
            "code": hh.code,
            "shelter_id": sh.id,
            "shelter_name": sh.name,
            "people": hh.people,
            "distance_km": round(dist[h][s] / 1000, 2),
        })
        row = summary[sh.id]
        row["people"] += hh.people
        row["vulnerable"] += hh.vulnerable
        row["medical"] += hh.medical_needs
        row["cold"] += hh.cold_storage_needs
        row["mobility"] += hh.mobility_needs
        row["households"] += 1

    shelter_summary = []
    for s in req.shelters:
        row = summary[s.id]
        reasons = []
        if row["medical"] and s.has_medic:
            reasons.append(f"has a medic for {row['medical']} people with medical needs")
        if row["cold"] and s.has_cold_storage:
            reasons.append("cold storage for insulin")
        if row["mobility"] and s.road_access:
            reasons.append("road access for people with limited mobility")
        if row["medical"] and not s.has_medic:
            reasons.append("WARNING: no medic on site, send a paramedic")
        if row["people"]:
            left = s.capacity_remaining - row["people"]
            reasons.append(f"{left} places left after this")
        shelter_summary.append({**row, "reasons": reasons, "capacity_remaining": s.capacity_remaining})

    people_assigned = sum(a["people"] for a in assignments)
    people_total = sum(h.people for h in req.households)
    return {
        "solver": solver,
        "status": status,
        "assignments": assignments,
        "shelter_summary": sorted(shelter_summary, key=lambda r: -r["people"]),
        "unassigned": unassigned,
        "people_assigned": people_assigned,
        "people_total": people_total,
        "resources": estimate_resources(req.needs, people_total, req.days),
        "notes": ["Distances are straight-line; confirm routes with field teams.", "A coordinator must approve this plan."],
    }
