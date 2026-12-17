from decimal import Decimal
import csv
import hashlib
import sqlite3
from collections import Counter

import pytest
from sqlalchemy import text

from app import db, seed
from app.main import app


def test_archive_image_matches_csv_and_live_records(isolated_db):
    assert hashlib.sha256(seed.STARTER.read_bytes()).hexdigest() == seed.STARTER_SHA256
    with seed.verified_starter() as original, isolated_db.connect() as migrated:
        for table in ("tasks", "lessons", "sprints", "team_members"):
            sql = f"select * from {table} order by id"
            assert original.execute(sql).fetchall() == migrated.exec_driver_sql(sql).fetchall()
        tasks = migrated.exec_driver_sql("select s.name,t.title,t.owner,t.task_type,t.estimate_days,"
                 "t.actual_days,t.slip_reason,t.status from tasks t join sprints s on s.id=t.sprint_id")
        with (db.ROOT.parent / "sample_data/synthetic_tasks.csv").open() as source:
            rows = [(r["sprint"], r["title"], r["owner"], r["task_type"], float(r["estimate_days"]),
                     float(r["actual_days"]), r["slip_reason"], r["status"]) for r in csv.DictReader(source)]
        assert Counter(tasks) == Counter(rows)
        assert migrated.exec_driver_sql("pragma integrity_check").scalar() == "ok"
        assert not migrated.exec_driver_sql("pragma foreign_key_check").all()
    seed.seed()
    with isolated_db.connect() as connection:
        assert connection.execute(text("select count(*) from tasks")).scalar() == len(rows)
        assert connection.execute(text("select count(*) from sprint_completion_order")).scalar() == 5


def test_incomplete_existing_database_is_preserved(isolated_db):
    # Use the directory allocated specifically to this test.
    from pathlib import Path
    path = Path(isolated_db.url.database).with_name("partial.sqlite3")
    with sqlite3.connect(path) as conn:
        conn.execute("create table tasks(id integer)")
        conn.execute("insert into tasks values (1)")
    engine = db.make_engine(f"sqlite:///{path}")
    try:
        with pytest.raises(RuntimeError, match="Incomplete"):
            seed.seed(engine)
        with sqlite3.connect(path) as conn:
            assert conn.execute("select * from tasks").fetchall() == [(1,)]
    finally:
        engine.dispose()


def test_dashboard_uses_completed_records_only(client):
    output = client.get("/api/dashboard").json()
    completed = [r for r in output["tasks"] if r["status"] == "completed"]
    for totals in output["sprint_totals"] + [output["metrics"]]:
        rows = [r for r in completed if "sprint_id" not in totals or r["sprint_id"] == totals["sprint_id"]]
        assert totals["completed_tasks"] == len(rows)
        # Exact decimal sums of the stored values, without binary artifacts.
        assert totals["estimated_days"] == float(sum(Decimal(str(r["estimate_days"])) for r in rows))
        assert totals["actual_days"] == float(sum(Decimal(str(r["actual_days"])) for r in rows))
    for origin in ("http://127.0.0.1:5173", "http://localhost:5173"):
        headers = {"Origin": origin, "Access-Control-Request-Method": "POST",
                   "Access-Control-Request-Headers": "Content-Type, Idempotency-Key"}
        response = client.options("/api/sprints", headers=headers)
        assert response.status_code == 200 and response.headers["access-control-allow-origin"] == origin


# Independent transcription of the v1 wire types. ? after a key means optional;
# |null describes a required nullable value. Enum members are checked separately.
RECORDS = {
    "HealthCheck": "status:string service:string",
    "Member": "name:string role:string capacity_days:number",
    "Sprint": "id:integer name:string status:string",
    "SprintCreate": "name:string",
    "Input": "title:string owner:string task_type:string estimate_days:number",
    "Task": "title:string owner:string task_type:string estimate_days:number id:integer sprint_id:integer status:string actual_days:number|null slip_reason:string|null",
    "TaskCreate": "title:string owner:string task_type:string estimate_days:number sprint_id:integer",
    "TaskClose": "actual_days:number slip_reason?:string",
    "Receipt": "stored:boolean mode:string warning?:string",
    "CreatedTask": "id:integer status:string",
    "ClosedTask": "id:integer status:string memory:Receipt",
    "RetroRequest": "sprint_id:integer",
    "Retro": "new_lessons:string[] lesson_count:integer",
    "Lesson": "id:integer text:string source:string confidence:number|null task_ids:integer[]",
    "Source": "task_ids:integer[] lesson_ids:integer[]",
    "Dashboard": "team:Member[] sprints:Sprint[] tasks:Task[] metrics:Metrics sprint_totals:SprintTotal[]",
    "Metrics": "completed_tasks:integer total_tasks:integer sprint_count:integer portfolio_accuracy:number|null estimated_days:number actual_days:number",
    "SprintTotal": "sprint_id:integer estimated_days:number actual_days:number completed_tasks:integer",
    "Profile": "owner:string|null task_type:string|null factor:number sample_count:integer confidence:string task_ids:integer[]",
    "Calibration": "profiles:Profile[] by_owner:Profile[] by_category:Profile[] limitations:string[]",
    "CompareRequest": "tasks:Input[]", "PlanRequest": "tasks:Input[] memory_enabled?:boolean",
    "Load": "owner:string planned_days:number capacity_days:number over_capacity:boolean",
    "Row": "input_index:integer title:string owner:string task_type:string raw_estimate_days:number adjusted_estimate_days:number calibration_factor:number sample_count:integer evidence:string history:Task[] lesson_ids:integer[] warnings:string[]",
    "Plan": "tasks:Row[] raw_total_days:number adjusted_total_days:number overage_percent:number memory_enabled:boolean capacity_by_owner:Load[] capacity_warnings:string[] explanation:string explanation_source:string memory_source:string notices:string[]",
    "Compare": "snapshot_id:string off:Plan on:Plan delta_days:number delta_percent:number",
    "Integrations": "hindsight:string groq:string mode:string notices:string[]",
    "Layers": "task_memory:integer person_patterns:integer team_lessons:integer",
    "Memory": "mode:string layers:Layers lessons:Lesson[]",
    "SearchResult": "text:string type:string task_ids:integer[] lesson_ids:integer[]",
    "Recall": "mode:string query:string results:SearchResult[] notices:string[]",
    "Reflect": "mode:string query:string reflection:string|null sources:Source notices:string[]",
    "Sync": "stored:integer skipped:integer failed:integer notices:string[]",
    "Replay": "sprint_id:integer training_sprint_ids:integer[] status:string rows:ReplayRow[] metrics:ReplayMetrics|null limitations:string[]",
    "ReplayRow": "task_id:integer original_days:number predicted_days:number actual_days:number original_error_days:number calibrated_error_days:number evidence_task_ids:integer[]",
    "ReplayMetrics": "evaluated:integer improved:integer unchanged:integer worse:integer original_mae_days:number calibrated_mae_days:number error_reduction_percent:number|null",
    "Constraint": "input_index:integer priority:string|null depends_on:integer[]|null protected:boolean|null",
    "RescueRequest": "snapshot_id:string tasks:Input[] constraints:Constraint[]",
    "Rescue": "snapshot_id:string before:Load[] after:Load[] deferrals:Deferral[] remaining_overloaded:string[] notices:string[]",
    "Deferral": "input_index:integer reason:string freed_days:number", "Empty": "",
}

ROUTES = {
    "health": ("get", None, "HealthCheck"), "dashboard": ("get", None, "Dashboard"),
    "calibration": ("get", None, "Calibration"), "plan": ("post", "PlanRequest", "Plan"),
    "plan/compare": ("post", "CompareRequest", "Compare"), "sprints": ("post", "SprintCreate", "Sprint"),
    "tasks": ("post", "TaskCreate", "CreatedTask"), "tasks/{task_id}/close": ("post", "TaskClose", "ClosedTask"),
    "sprints/{sprint_id}/complete": ("post", "Empty", "Sprint"), "retrospective": ("post", "RetroRequest|null", "Retro"),
    "memory": ("get", None, "Memory"), "memory/recall": ("get", None, "Recall"),
    "memory/reflect": ("get", None, "Reflect"), "integrations": ("get", None, "Integrations"),
    "memory/sync": ("post", "Empty", "Sync"), "replay/{sprint_id}": ("get", None, "Replay"),
    "rescue": ("post", "RescueRequest", "Rescue"),
}


def wire(schema):
    if "$ref" in schema:
        return schema["$ref"].split("/")[-1]
    if "anyOf" in schema:
        return "|".join(wire(item) for item in schema["anyOf"])
    if schema["type"] == "array":
        return wire(schema["items"]) + "[]"
    return schema["type"]


def test_openapi_agrees_with_v1(client):
    spec = client.get("/openapi.json").json()
    assert set(spec["paths"]) == {"/api/" + path for path in ROUTES}
    for path, (method, body, result) in ROUTES.items():
        ops = spec["paths"]["/api/" + path]
        assert set(ops) == {method}
        op = ops[method]
        if body:
            assert wire(op["requestBody"]["content"]["application/json"]["schema"]) == body
        else:
            assert "requestBody" not in op
        code = "201" if path == "sprints" else "200"
        assert wire(op["responses"][code]["content"]["application/json"]["schema"]) == result
    for name, fields in RECORDS.items():
        record = spec["components"]["schemas"][name]
        actual = record["properties"]
        required = record.get("required", [])
        shape = {field + ("" if field in required else "?"): wire(value) for field, value in actual.items()}
        assert shape == dict(field.split(":") for field in fields.split()), name


def test_restart_keeps_outcome_lesson_and_idempotent_receipt(client, isolated_db, monkeypatch):
    from uuid import uuid4
    from fastapi.testclient import TestClient
    from sqlalchemy.orm import sessionmaker

    response = client.post("/api/sprints", json={"name": "Restart fixture"})
    sprint = response.json()["id"]
    task = client.post("/api/tasks", json={"sprint_id": sprint, "owner": "Dev",
                       "task_type": "DevOps", "title": "Restart fixture task", "estimate_days": 1}).json()["id"]
    endpoint = f"/api/tasks/{task}/close"
    key = {"Idempotency-Key": str(uuid4())}
    outcome = {"actual_days": 2, "slip_reason": "Disposable test reason"}
    receipt = client.post(endpoint, json=outcome, headers=key).json()
    assert receipt["status"] == "completed"
    assert client.post(f"/api/sprints/{sprint}/complete", json={}).status_code == 200
    assert client.post("/api/retrospective", json={"sprint_id": sprint}).json()["new_lessons"]
    isolated_db.dispose()
    reopened = db.make_engine(str(isolated_db.url))
    monkeypatch.setattr(db, "engine", reopened)
    monkeypatch.setattr(db, "SessionLocal", sessionmaker(reopened, expire_on_commit=False))
    try:
        with TestClient(app) as restarted:
            assert restarted.post(endpoint, json=outcome, headers=key).json() == receipt
            dashboard = restarted.get("/api/dashboard").json()
            assert next(t for t in dashboard["tasks"] if t["id"] == task)["actual_days"] == 2
            lessons = restarted.get("/api/memory").json()["lessons"]
            assert any(t["task_ids"] == [task] for t in lessons)
            recalled = restarted.get("/api/memory/recall", params={"q": outcome["slip_reason"]}).json()
            assert any(task in r["task_ids"] for r in recalled["results"])
    finally:
        reopened.dispose()


def test_null_dashboard_accuracy_and_storage_error(client, db, monkeypatch):
    db.execute(text("update tasks set actual_days=null"))
    db.commit()
    assert client.get("/api/dashboard").json()["metrics"]["portfolio_accuracy"] is None
    from sqlalchemy.exc import OperationalError
    from sqlalchemy.orm import Session
    def broken(*args):
        raise OperationalError("private SQL", {}, Exception("private credentials"))
    monkeypatch.setattr(Session, "query", broken)
    response = client.get("/api/dashboard")
    assert response.status_code == 503
    assert response.json() == {"detail": "Required database operation could not be completed."}


def test_nonfinite_estimates_and_ambiguous_types_return_json(client):
    for invalid in ("NaN", "Infinity", "-Infinity", "true", '"3"'):
        body = '{"tasks":[{"title":"Isolated fixture","owner":"Dev","task_type":"DevOps","estimate_days":' + invalid + '}]}'
        response = client.post("/api/plan", content=body, headers={"Content-Type":"application/json"})
        assert response.status_code == 422
        assert "detail" in response.json()
