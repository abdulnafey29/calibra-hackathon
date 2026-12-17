from fastapi.testclient import TestClient
from app.main import app

def test_health():
    with TestClient(app) as client:
        assert client.get("/api/health").json()["status"] == "ok"

def test_dashboard_has_seed_data():
    with TestClient(app) as client:
        data = client.get("/api/dashboard").json()
    assert data["metrics"]["total_tasks"] >= 50
    assert len(data["team"]) == 5

def test_memory_off_on_comparison():
    with TestClient(app) as client:
        body = {"tasks": [{"title": "UI refresh", "owner": "Aarav", "task_type": "Frontend", "estimate_days": 2}],
            "memory_enabled": False}
        off = client.post("/api/plan", json=body)
        assert off.status_code == 200
        body["memory_enabled"] = True
        on = client.post("/api/plan", json=body)
        assert on.status_code == 200
        assert on.json()["adjusted_total_days"] >= off.json()["adjusted_total_days"]

def test_unknown_task_close_returns_404():
    with TestClient(app) as client:
        response = client.post("/api/tasks/999999/close", json={"actual_days": 2, "slip_reason": "test"})
        assert response.status_code == 404
