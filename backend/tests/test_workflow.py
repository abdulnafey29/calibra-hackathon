"""Exercise the persistent workflow against the disposable starter database."""
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest
from sqlalchemy import select

from app.models import Task


def headers():
    return {"Idempotency-Key": str(uuid4())}


def create_sprint(client, name="Disposable workflow"):
    response = client.post("/api/sprints", json={"name": name})
    assert response.status_code == 201, response.text
    return response.json()["id"]


def task_body(sprint_id, **changes):
    return {"sprint_id": sprint_id, "title": "Isolated fixture", "owner": "Aarav",
            "task_type": "Frontend", "estimate_days": 2, **changes}


def create_task(client, sprint_id, **changes):
    response = client.post("/api/tasks", json=task_body(sprint_id, **changes))
    assert response.status_code == 200, response.text
    return response.json()["id"]


def test_idempotency_conflicts_and_validation(client):
    key = headers()
    first = client.post("/api/sprints", json={"name": "  Isolated sprint  "}, headers=key)
    assert first.status_code == 201
    assert first.json()["name"] == "Isolated sprint"
    assert first.json()["status"] == "active"
    assert client.post("/api/sprints", json={"name": "Isolated sprint"}, headers=key).json() == first.json()
    assert client.post("/api/sprints", json={"name": "Different"}, headers=key).status_code == 409
    assert client.post("/api/sprints", json={"name": "isolated SPRINT"}).status_code == 409
    assert client.post("/api/tasks", json=task_body(first.json()["id"]), headers=key).status_code == 409
    for invalid in ("   ", "x" * 41):
        assert client.post("/api/sprints", json={"name": invalid}).status_code == 422


def test_concurrent_retries_create_only_one_sprint(client):
    key = headers()
    def post(_):
        return client.post("/api/sprints", json={"name": "Concurrent fixture"}, headers=key)

    with ThreadPoolExecutor(max_workers=4) as pool:
        responses = list(pool.map(post, range(8)))
    assert all(response.status_code == 201 for response in responses)
    assert len({response.json()["id"] for response in responses}) == 1


def test_protect_completed_history_and_unknown_ids(client):
    original = client.get("/api/dashboard").json()
    sprint_id = original["sprints"][0]["id"]
    task_id = original["tasks"][0]["id"]
    assert client.post("/api/tasks", json=task_body(sprint_id)).status_code == 409
    assert client.post(f"/api/tasks/{task_id}/close", json={"actual_days": 2}).status_code == 409
    assert client.post(f"/api/sprints/{sprint_id}/complete", json={}).status_code == 409
    assert client.post("/api/retrospective", json={"sprint_id": 999999}).status_code == 404
    assert client.post("/api/tasks", json=task_body(999999)).status_code == 404
    assert client.post("/api/sprints/999999/complete", json={}).status_code == 404
    assert client.get("/api/dashboard").json() == original


@pytest.mark.parametrize(("changes","expected"), [
    ({"title": " x "}, 422), ({"task_type": "   "}, 422),
    ({"estimate_days": -1}, 422), ({"estimate_days": 91}, 422),
    ({"owner": "No such owner"}, 400),
])
def test_reject_invalid_tasks(client, changes, expected):
    sprint_id = create_sprint(client)
    assert client.post("/api/tasks", json=task_body(sprint_id, **changes)).status_code == expected


def test_lifecycle_and_grounded_lessons(client, monkeypatch):
    from app import memory

    deliveries = []
    def remember(db, task_id):
        deliveries.append(task_id)
        # Another connection must already see the committed outcome.
        with db.bind.connect() as connection:
            status = connection.scalar(select(Task.status).where(Task.id == task_id))
        assert status == "completed"
        return {"mode": "local", "stored": False, "warning": "Offline during isolated test"}

    monkeypatch.setattr(memory, "retain_task", remember)
    delivered_lessons = []
    monkeypatch.setattr(memory, "retain_lesson", lambda db, i: delivered_lessons.append(i))
    original = client.get("/api/memory").json()["lessons"]
    sprint_id = create_sprint(client)
    finish = f"/api/sprints/{sprint_id}/complete"
    assert client.post(finish, json={}).status_code == 409
    key = headers()
    task = client.post("/api/tasks", json=task_body(sprint_id), headers=key)
    assert task.json()["status"] == "planned"
    assert client.post("/api/tasks", json=task_body(sprint_id), headers=key).json() == task.json()
    assert client.post(finish, json={}).status_code == 409
    task_id = task.json()["id"]
    close = f"/api/tasks/{task_id}/close"
    for actual in (0, -1, 366):
        assert client.post(close, json={"actual_days": actual}).status_code == 422
    assert client.post(close, json={"actual_days": 3, "slip_reason":"   "}).status_code == 422
    key = headers()
    data = {"actual_days": 3, "slip_reason":" Fixture dependency "}
    first = client.post(close, json=data, headers=key)
    assert first.json()["memory"]["warning"] == "Offline during isolated test"
    assert client.post(close, json=data, headers=key).json() == first.json()
    assert client.post(close, json=data).status_code == 409
    assert deliveries == [task_id]
    record = next(t for t in client.get("/api/dashboard").json()["tasks"] if t["id"] == task_id)
    assert record["actual_days"] == 3
    assert record["slip_reason"] == "Fixture dependency"
    key = headers()
    complete = client.post(finish, json={}, headers=key)
    assert complete.json()["status"] == "completed"
    assert client.post(finish, json={}, headers=key).json() == complete.json()
    assert client.post("/api/tasks", json=task_body(sprint_id)).status_code == 409

    key = headers()
    req = {"sprint_id": sprint_id}
    retro = client.post("/api/retrospective", json=req, headers=key)
    assert retro.status_code == 200, retro.text
    assert len(retro.json()["new_lessons"]) == 1
    assert client.post("/api/retrospective", json=req, headers=key).json() == retro.json()
    assert client.post("/api/retrospective", json=req).json()["new_lessons"] == []
    lessons = client.get("/api/memory").json()["lessons"]
    new = next(row for row in lessons if row["id"] in delivered_lessons)
    assert len(delivered_lessons) == 1
    assert all(row in lessons for row in original)
    assert new["task_ids"] == [task_id]
    assert new["confidence"] is None
    assert "Fixture dependency" in new["text"]


def test_provider_exception_preserves_local_write(client, monkeypatch):
    from app import memory

    def fail(*args):
        raise TimeoutError("disposable test error")

    monkeypatch.setattr(memory,"retain_task",fail)
    task_id = create_task(client, create_sprint(client))
    url = f"/api/tasks/{task_id}/close"
    key = headers()
    result = client.post(url, json={"actual_days": 1}, headers=key)
    assert result.status_code == 200
    assert result.json()["memory"]["warning"]
    assert result.json()["memory"]["stored"] is False
    assert client.post(url, json={"actual_days": 1}, headers=key).json() == result.json()
    row = next(t for t in client.get("/api/dashboard").json()["tasks"] if t["id"] == task_id)
    assert row["slip_reason"] is None


def test_bodyless_retrospective_deduplicates_scoped_work(client, monkeypatch):
    from app import memory

    monkeypatch.setattr(memory,"retain_lesson",lambda *_: None)
    data = client.get("/api/dashboard").json()
    scoped = client.post("/api/retrospective", json={"sprint_id": data["sprints"][0]["id"]}).json()
    assert scoped["new_lessons"]
    first = client.post("/api/retrospective")
    assert first.status_code == 200
    assert client.post("/api/retrospective").json() == {
        "new_lessons": [], "lesson_count": first.json()["lesson_count"]
    }


def test_retry_resumes_interrupted_postcommit_delivery(client, monkeypatch):
    from app import memory, writes

    sprint_id = create_sprint(client)
    task_id = create_task(client, sprint_id)
    url = f"/api/tasks/{task_id}/close"
    key = headers()

    def interrupted(*_):
        raise RuntimeError("interrupted after local commit")

    with monkeypatch.context() as patch:
        patch.setattr(writes, "_deliver_task", interrupted)
        with pytest.raises(RuntimeError, match="interrupted after local commit"):
            client.post(url, json={"actual_days": 1}, headers=key)
    deliveries = []
    def deliver(db, task_id):
        deliveries.append(task_id)
        return {"mode": "local", "stored": False}

    monkeypatch.setattr(memory, "retain_task", deliver)
    response = client.post(url, json={"actual_days": 1}, headers=key)
    assert response.json() == {"id": task_id, "status": "completed",
                               "memory": {"mode": "local", "stored": False}}
    assert client.post(url, json={"actual_days": 1}, headers=key).json() == response.json()
    assert deliveries == [task_id]


def test_completion_sequence_uses_actual_completion_order(client, db):
    from app.models import Completion

    first = create_sprint(client, "Created first")
    second = create_sprint(client, "Created second")
    for sprint_id in (second, first):
        task_id = create_task(client, sprint_id)
        assert client.post(f"/api/tasks/{task_id}/close", json={"actual_days": 2}).status_code == 200
        assert client.post(f"/api/sprints/{sprint_id}/complete", json={}).status_code == 200
    assert db.get(Completion, second).sequence < db.get(Completion, first).sequence
