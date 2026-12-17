"""Regression tests for spec items without an explicit test elsewhere. Disposable storage only."""
import asyncio

from app import intelligence, memory
from app.providers import HindsightGateway


def draft(estimate, owner="Aarav", category="No history", title="Disposable draft"):
    return dict(title=title, owner=owner, task_type=category, estimate_days=estimate)


def test_replay_zero_baseline_returns_null_reduction():
    rows = [dict(original_error_days=0.0, calibrated_error_days=0.0),
            dict(original_error_days=0.0, calibrated_error_days=0.0)]
    metrics = intelligence.error_metrics(rows)
    assert metrics["original_mae_days"] == 0 and metrics["error_reduction_percent"] is None
    assert (metrics["improved"], metrics["unchanged"], metrics["worse"]) == (0, 2, 0)


def test_replay_preserves_negative_improvement():
    rows = [dict(original_error_days=1.0, calibrated_error_days=1.5),
            dict(original_error_days=1.0, calibrated_error_days=1.0)]
    metrics = intelligence.error_metrics(rows)
    # Original MAE 1.0, calibrated MAE 1.25: a 25 % increase in error is reported as -25.0.
    assert metrics["error_reduction_percent"] == -25.0
    assert (metrics["improved"], metrics["unchanged"], metrics["worse"]) == (0, 1, 1)


def test_replay_active_sprint_conflicts(client):
    sprint = client.post("/api/sprints", json={"name": "Disposable replay"}).json()
    assert client.get(f"/api/replay/{sprint['id']}").status_code == 409
    assert client.get("/api/replay/99999").status_code == 404


def rescue(client, estimates, constraints):
    tasks = [draft(e) for e in estimates]
    snapshot = client.post("/api/plan/compare", json={"tasks": tasks}).json()["snapshot_id"]
    return client.post("/api/rescue", json=dict(tasks=tasks, snapshot_id=snapshot, constraints=constraints))


def test_rescue_with_missing_constraints_defers_nothing(client):
    response = rescue(client, [8, 6], [
        dict(input_index=0, priority=None, protected=False, depends_on=[]),
        dict(input_index=1, priority="low", protected=None, depends_on=None)])
    data = response.json()
    assert response.status_code == 200 and data["deferrals"] == []
    assert data["before"] == data["after"] and data["remaining_overloaded"] == ["Aarav"]
    assert any("Supply priority" in n for n in data["notices"])


def test_rescue_without_overload_changes_nothing(client):
    data = rescue(client, [2, 3], [
        dict(input_index=i, priority="low", protected=False, depends_on=[]) for i in range(2)]).json()
    assert data["deferrals"] == [] and data["remaining_overloaded"] == [] and data["notices"] == []
    assert data["before"] == data["after"]


def test_sprint_names_are_unique_case_insensitively(client):
    assert client.post("/api/sprints", json={"name": "  Disposable  "}).status_code == 201
    response = client.post("/api/sprints", json={"name": "disposable"})
    assert response.status_code == 409 and response.json() == {"detail": "Sprint name already exists"}
    for invalid in ("", " ", "x" * 41):
        assert client.post("/api/sprints", json={"name": invalid}).status_code == 422


def test_repeat_closure_is_rejected(client):
    sprint = client.post("/api/sprints", json={"name": "Disposable closure"}).json()
    task = client.post("/api/tasks", json={**draft(2, category="Frontend"), "sprint_id": sprint["id"]}).json()
    first = client.post(f"/api/tasks/{task['id']}/close", json={"actual_days": 2})
    assert first.status_code == 200 and first.json()["memory"]["stored"] is False
    again = client.post(f"/api/tasks/{task['id']}/close", json={"actual_days": 3, "slip_reason": "Later"})
    assert again.status_code == 409
    stored = [t for t in client.get("/api/dashboard").json()["tasks"] if t["id"] == task["id"]][0]
    assert (stored["actual_days"], stored["slip_reason"]) == (2, None)
    assert client.post(f"/api/tasks/{task['id']}/close", json={"actual_days": 0}).status_code == 422
    assert client.post(f"/api/tasks/{task['id']}/close", json={"actual_days": 366}).status_code == 422


def test_provider_timeout_falls_back_to_local_with_notice(client, monkeypatch):
    monkeypatch.setenv("HINDSIGHT_API_KEY", "disposable-test-key")
    monkeypatch.setenv("HINDSIGHT_BASE_URL", "https://isolated.invalid")
    monkeypatch.setenv("HINDSIGHT_BANK_ID", "disposable-test-bank")
    adapter = HindsightGateway()

    async def hang(method, kwargs):
        raise asyncio.TimeoutError()

    monkeypatch.setattr(adapter, "_request", hang)
    monkeypatch.setattr(memory, "gateway", adapter)
    data = client.get("/api/memory/recall", params={"q": "vendor sandbox"}).json()
    assert data["mode"] == "local" and data["results"]
    assert all(r["task_ids"] or r["lesson_ids"] for r in data["results"])
    assert any("failed or timed out" in n for n in data["notices"])
    status = client.get("/api/integrations").json()
    assert status["hindsight"] == "degraded" and status["mode"] == "local"


def test_empty_local_recall_is_a_successful_empty_list(client):
    data = client.get("/api/memory/recall", params={"q": "zzzunmatchedtermzzz"}).json()
    assert data["results"] == [] and data["mode"] == "local"


def test_dashboard_totals_are_exact_decimal_sums(client):
    totals = client.get("/api/dashboard").json()["sprint_totals"]
    for row in totals:
        for field in ("estimated_days", "actual_days"):
            assert row[field] == round(row[field], 1), (row["sprint_id"], field, row[field])


def test_retrospective_deduplicates_lessons_by_meaning_across_sprints(client):
    before = client.get("/api/memory").json()["lessons"]
    sprint_ids = [s["id"] for s in client.get("/api/dashboard").json()["sprints"]]
    for sprint_id in sprint_ids:
        assert client.post("/api/retrospective", json={"sprint_id": sprint_id}).status_code == 200
    assert client.post("/api/retrospective").json()["new_lessons"] == []
    lessons = client.get("/api/memory").json()["lessons"]
    texts = [" ".join(l["text"].split()).casefold() for l in lessons]
    assert len(texts) == len(set(texts)), "the same lesson was stored more than once"
    # Supplied lessons are preserved exactly; merged lessons cite every supporting sprint.
    assert lessons[:len(before)] == before
    merged = [l for l in lessons[len(before):] if len(l["task_ids"]) > 1]
    assert merged and all(l["source"].endswith("retrospective") for l in merged)
    dashboard = {t["id"]: t for t in client.get("/api/dashboard").json()["tasks"]}
    for lesson in merged:
        sprints = {dashboard[i]["sprint_id"] for i in lesson["task_ids"]}
        if len(sprints) > 1:
            assert all(f"Sprint {s}" in lesson["source"] for s in sprints), lesson["source"]


def test_unconfigured_close_receipt_is_explicit(client):
    sprint = client.post("/api/sprints", json={"name": "Disposable receipt"}).json()
    task = client.post("/api/tasks", json={**draft(2, category="Frontend"), "sprint_id": sprint["id"]}).json()
    receipt = client.post(f"/api/tasks/{task['id']}/close", json={"actual_days": 2}).json()["memory"]
    assert receipt == {"stored": False, "mode": "local",
                       "warning": "Hindsight is not configured. The record is kept in local memory only."}
