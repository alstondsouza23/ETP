from fastapi.testclient import TestClient

from app.main import app
from app.optimizer import PlanRequest, _solve_greedy, haversine_m, plan

client = TestClient(app)

SHELTERS = [
    {"id": "A", "name": "Shelter A", "lat": 12.9340, "lng": 77.6120, "capacity_remaining": 50, "has_medic": False, "road_access": True},
    {"id": "B", "name": "Shelter B", "lat": 12.9250, "lng": 77.6200, "capacity_remaining": 20, "has_medic": True, "has_cold_storage": True},
    {"id": "C", "name": "Shelter C", "lat": 12.9150, "lng": 77.6400, "capacity_remaining": 30, "road_access": False},
]


def hh(i: int, people: int, **kw) -> dict:
    return {"id": f"h{i}", "code": f"HH-{i}", "lat": 12.935 + i * 0.001, "lng": 77.625, "people": people, **kw}


def test_medical_households_go_to_the_shelter_with_a_medic() -> None:
    req = {
        "households": [hh(1, 3, medical_needs=2, cold_storage_needs=1, vulnerable=2), hh(2, 3), hh(3, 4)],
        "shelters": SHELTERS,
        "needs": {"total": 10, "diabetes": 1},
    }
    r = client.post("/optimize/shelters", json=req)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["solver"] == "ortools-cp-sat"
    placed = {a["household_id"]: a["shelter_id"] for a in body["assignments"]}
    assert placed["h1"] == "B"
    assert body["people_assigned"] == 10
    b = next(s for s in body["shelter_summary"] if s["shelter_id"] == "B")
    assert any("medic" in reason for reason in b["reasons"])
    items = {i["item"] for i in body["resources"]}
    assert "insulin" in items and "cold storage (2-8 °C)" in items


def test_capacity_is_respected_and_families_stay_together() -> None:
    small = [{**SHELTERS[1], "capacity_remaining": 5}]
    req = PlanRequest.model_validate({"households": [hh(1, 3), hh(2, 3), hh(3, 2)], "shelters": small})
    out = plan(req)
    assert sum(a["people"] for a in out["assignments"]) <= 5
    assert out["unassigned"], "someone must be left unplaced when capacity is short"
    # Greedy fallback obeys the same rules
    dist = [[haversine_m(h.lat, h.lng, s.lat, s.lng) for s in req.shelters] for h in req.households]
    g, solver, _ = _solve_greedy(req, dist)
    assert solver == "greedy"
    assert sum(req.households[h].people for h, s in g.items() if s is not None) <= 5


def test_mobility_needs_avoid_shelters_without_road_access() -> None:
    near_c = {"id": "h9", "lat": 12.9152, "lng": 77.6398, "people": 2, "mobility_needs": 1}
    out = plan(PlanRequest.model_validate({"households": [near_c], "shelters": SHELTERS}))
    assert out["assignments"][0]["shelter_id"] != "C"


def test_rejects_empty_requests() -> None:
    assert client.post("/optimize/shelters", json={"households": [], "shelters": SHELTERS}).status_code == 400
