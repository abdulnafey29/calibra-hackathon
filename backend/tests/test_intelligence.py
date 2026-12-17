"""Contract regressions using the disposable database and supplied history."""
from types import SimpleNamespace

import pytest

from app import intelligence
from app.estimation import profiles, prediction


def historical(id_, ratio, owner="one", category="Work"):
    return SimpleNamespace(id=id_, owner=owner, task_type=category, estimate_days=1,
                           actual_days=ratio, status="completed")


@pytest.mark.parametrize(("ratios", "factor"), [
    ([], 1), ([8], 1), ([100, 1], 2), ([0.2, 0.1, 0.01], 0.75),
    ([100, 100, 100], 2.5), ([1, 1.5, 100], 1.5),
])
def test_estimator_clamps_median_then_shrinks(ratios, factor):
    rows = [historical(i, ratio) for i, ratio in enumerate(ratios)]
    adjusted, actual_factor = prediction(1.2345, rows)
    assert actual_factor == pytest.approx(factor)
    assert adjusted == (1.2345 if factor == 1 else round(factor * 1.2345, 1))


def test_estimator_applies_unrounded_factor():
    records = [historical(1, 1.25004), historical(2, 1.25004), historical(3, 1.25004)]
    estimate, factor = prediction(81, records)
    assert round(81 * round(factor, 4), 1) != estimate
    assert estimate == round(81 * factor, 1)


def test_profiles_use_distinct_marginals_and_sorted_source_ids():
    records = [historical(4, 3, "two"), historical(3, 2, category="work"),
               historical(2, 1), historical(1, 1, category="Other")]
    result = profiles(records)
    assert [(p["owner"], p["task_ids"]) for p in result["by_owner"]] == [
        ("one", [1, 2, 3]), ("two", [4])]
    assert [(p["task_type"], p["task_ids"]) for p in result["by_category"]] == [
        ("other", [1]), ("work", [2, 3, 4])]
    assert result["profiles"][1]["sample_count"] == 2
    assert result["profiles"][1]["confidence"] == "Medium"
    assert result["profiles"][0]["confidence"] == "Low"


def draft(estimate=6, category="Frontend"):
    return dict(title="Draft work", owner="Aarav", task_type=category, estimate_days=estimate)


def test_off_calls_no_provider_and_leaks_no_history(client, monkeypatch):
    def unexpected(*args, **kwargs):
        pytest.fail("OFF attempted to access external or historical context")
    monkeypatch.setattr(intelligence.memory, "planning_context", unexpected)
    monkeypatch.setattr(intelligence.agent, "explain_plan", unexpected)
    monkeypatch.setattr(intelligence, "snapshot", unexpected)
    body = {"tasks": [draft(10.12345)], "memory_enabled": False}
    result = client.post("/api/plan", json=body).json()
    assert result["raw_total_days"] == result["adjusted_total_days"] == 10.12345
    assert result["memory_source"] == "off"
    assert result["capacity_warnings"]
    row = result["tasks"][0]
    assert row["history"] == row["lesson_ids"] == row["warnings"] == []
    assert row["calibration_factor"] == 1 and row["sample_count"] == 0


def test_comparison_freezes_ordered_evidence(client, monkeypatch):
    body = {"tasks": [draft(2), draft(3, "FRONTEND"), draft(2.15, "No matches")]}
    first = client.post("/api/plan/compare", json=body).json()
    monkeypatch.setattr(intelligence.memory, "planning_context", lambda *_: pytest.fail("unfrozen context"))
    second = client.post("/api/plan/compare", json=body).json()
    assert first == second
    for mode in ("off", "on"):
        rows = first[mode]["tasks"]
        assert [r["input_index"] for r in rows] == [0, 1, 2]
        assert [r["raw_estimate_days"] for r in rows] == [2, 3, 2.15]
    first_row, second_row, unmatched = first["on"]["tasks"]
    assert first_row["history"] == second_row["history"]
    ids = [r["id"] for r in first_row["history"]]
    assert ids == sorted(ids) and len(ids) == first_row["sample_count"]
    assert unmatched["adjusted_estimate_days"] == 2.15
    assert unmatched["sample_count"] == 0
    assert first["delta_days"] == pytest.approx(first["on"]["adjusted_total_days"] - first["off"]["adjusted_total_days"])
    assert first["delta_percent"] == round(100 * first["delta_days"] / first["off"]["adjusted_total_days"], 1)


def constraint(index, priority="low", protected=False, dependencies=()):
    return dict(input_index=index, priority=priority, protected=protected, depends_on=list(dependencies))


def rescue_body(client, estimates, constraints):
    tasks = [draft(e, category="No history") for e in estimates]
    snapshot = client.post("/api/plan/compare", json={"tasks": tasks}).json()["snapshot_id"]
    return dict(tasks=tasks, snapshot_id=snapshot, constraints=constraints)


def test_rescue_rechecks_retained_prerequisites_and_load(client):
    body = rescue_body(client, [8, 6, 4, 7], [
        constraint(0), constraint(1, "medium", dependencies=[0]),
        constraint(2), constraint(3, "high", protected=True)])
    data = client.post("/api/rescue", json=body).json()
    assert [d["input_index"] for d in data["deferrals"]] == [2, 1, 0]
    assert data["before"][0]["planned_days"] == 25
    assert data["after"][0]["planned_days"] == 7
    assert data["remaining_overloaded"] == []


def test_rescue_respects_protection_and_reports_unresolved_work(client):
    body = rescue_body(client, [8, 6], [constraint(0), constraint(1, protected=True, dependencies=[0])])
    data = client.post("/api/rescue", json=body).json()
    assert data["before"] == data["after"]
    assert not data["deferrals"] and data["remaining_overloaded"] == ["Aarav"]


@pytest.mark.parametrize(("estimates", "constraints", "expected"), [
    ([1], [constraint(0)], 200),
    ([20], [constraint(0, priority=None)], 200),
    ([20], [constraint(0, protected=None)], 200),
    ([20], [dict(constraint(0), depends_on=None)], 200),
    ([20], [constraint(0, dependencies=[0])], 422),
    ([20], [constraint(1)], 422),
    ([20], [], 422),
    ([10, 20], [constraint(0), constraint(0)], 422),
    ([10, 20], [constraint(0, dependencies=[1, 1]), constraint(1)], 422),
    ([10, 20], [constraint(0, dependencies=[1]), constraint(1, dependencies=[0])], 422),
    ([20], [constraint(0, dependencies=[10])], 422),
])
def test_rescue_validation(client, estimates, constraints, expected):
    body = rescue_body(client, estimates, constraints)
    response = client.post("/api/rescue", json=body)
    assert response.status_code == expected
    if expected == 200:
        assert response.json()["deferrals"] == []
        assert response.json()["before"] == response.json()["after"]


def test_stale_snapshot_and_deterministic_tie_breaking(client):
    body = rescue_body(client, [4, 4, 3], [constraint(i) for i in range(3)])
    assert [d["input_index"] for d in client.post("/api/rescue", json=body).json()["deferrals"]] == [0]
    body["tasks"][0]["title"] = "Changed title"
    assert client.post("/api/rescue", json=body).status_code == 409


def test_replay_uses_only_earlier_outcomes(client, monkeypatch):
    monkeypatch.setattr(intelligence.memory, "planning_context", lambda *_: pytest.fail("cloud leakage"))
    dashboard = client.get("/api/dashboard").json()
    sprints = [s["id"] for s in dashboard["sprints"] if s["status"] == "completed"]
    tasks = {r["id"]: r for r in dashboard["tasks"]}
    for pos, sprint_id in enumerate(sprints):
        result = client.get(f"/api/replay/{sprint_id}").json()
        assert result["training_sprint_ids"] == sprints[:pos]
        if pos == 0:
            assert result["status"] == "insufficient_history" and result["metrics"] is None
            assert result["rows"] == []
            continue
        assert result["status"] == "ready"
        for row in result["rows"]:
            target = tasks[row["task_id"]]
            assert target["sprint_id"] == sprint_id
            training = [SimpleNamespace(**t) for t in tasks.values()
                        if t["sprint_id"] in sprints[:pos] and t["owner"] == target["owner"]
                        and t["task_type"].lower() == target["task_type"].lower()]
            assert row["evidence_task_ids"] == sorted(t.id for t in training)
            assert row["predicted_days"] == prediction(target["estimate_days"], training)[0]
            assert row["original_error_days"] == pytest.approx(abs(target["estimate_days"] - target["actual_days"]))
            assert row["calibrated_error_days"] == pytest.approx(abs(row["predicted_days"] - target["actual_days"]))
        assert result["metrics"]["evaluated"] == len(result["rows"])


@pytest.mark.parametrize(("original", "adjusted", "mae1", "mae2", "reduction", "counts"), [
    ([0, 0], [0, 2], 0, 1, None, (0, 1, 1)),
    ([1, 0], [1, 3], 0.5, 2, -300, (0, 1, 1)),
    ([0.001, 0.002], [0.001, 0.001], 0, 0, 33.3, (1, 1, 0)),
])
def test_replay_metrics_before_display_rounding(original, adjusted, mae1, mae2, reduction, counts):
    rows = [dict(original_error_days=a, calibrated_error_days=b) for a, b in zip(original, adjusted)]
    metrics = intelligence.error_metrics(rows)
    assert metrics["original_mae_days"] == mae1 and metrics["calibrated_mae_days"] == mae2
    assert metrics["error_reduction_percent"] == reduction
    assert (metrics["improved"], metrics["unchanged"], metrics["worse"]) == counts


def test_replay_is_independent_of_future_and_evaluation_outcomes(client, db):
    from app.models import Task
    from sqlalchemy import update

    baseline = client.get("/api/replay/2").json()
    db.execute(update(Task).where(Task.sprint_id > 2).values(actual_days=300))
    db.commit()
    assert client.get("/api/replay/2").json() == baseline
    db.execute(update(Task).where(Task.sprint_id == 2).values(actual_days=275))
    db.commit()
    changed = client.get("/api/replay/2").json()
    for old, new in zip(baseline["rows"], changed["rows"], strict=True):
        assert new["predicted_days"] == old["predicted_days"]
        assert new["evidence_task_ids"] == old["evidence_task_ids"]
        assert new["actual_days"] == 275
    assert changed["metrics"] != baseline["metrics"]


def test_replay_missing_outcomes_and_unknown_sprint(client, db):
    from app.models import Task
    from sqlalchemy import update

    assert client.get("/api/replay/987654").status_code == 404
    db.execute(update(Task).where(Task.sprint_id == 2).values(actual_days=None))
    db.commit()
    data = client.get("/api/replay/2").json()
    assert data["status"] == "insufficient_history" and data["rows"] == [] and data["metrics"] is None


def test_changed_capacity_invalidates_snapshot(client, db):
    from app.models import TeamMember
    from sqlalchemy import update

    body = rescue_body(client, [18], [constraint(0)])
    db.execute(update(TeamMember).where(TeamMember.name == body["tasks"][0]["owner"]).values(capacity_days=20))
    db.commit()
    assert client.post("/api/rescue", json=body).status_code == 409
