import json
from uuid import uuid4

import httpx
import pytest
from hindsight_client_api.models.recall_response import RecallResponse
from hindsight_client_api.models.recall_result import RecallResult
from hindsight_client_api.models.reflect_based_on import ReflectBasedOn
from hindsight_client_api.models.reflect_fact import ReflectFact
from hindsight_client_api.models.reflect_response import ReflectResponse
from hindsight_client_api.models.retain_response import RetainResponse
from sqlalchemy import select

from app import agent, memory
from app.providers import HindsightGateway, Retention


@pytest.fixture
def cloud(monkeypatch):
    """Real SDK response shapes with a transport that cannot access any network."""
    monkeypatch.setenv("HINDSIGHT_API_KEY", "disposable-test-key")
    monkeypatch.setenv("HINDSIGHT_BASE_URL", "https://isolated.invalid")
    monkeypatch.setenv("HINDSIGHT_BANK_ID", "disposable-test-bank")
    adapter = HindsightGateway()
    monkeypatch.setattr(memory, "gateway", adapter)
    state = {"items": {}, "calls": [], "names": [], "error": None, "partial": False}

    async def request(method, kwargs):
        state["calls"].append((method, kwargs))
        if state["error"]:
            raise state["error"]
        if method in ("retain", "retain_batch"):
            items = kwargs["items"] if method == "retain_batch" else [kwargs]
            state["items"].update({i["document_id"]: i for i in items})
            receipt_count = len(items) - int(state["partial"])
            return RetainResponse(success=True, bank_id=adapter.bank, items_count=receipt_count,
                                  var_async=False)
        facts = [dict(id=name, document_id=name, text="UNSUPPORTED cloud claim: 987% guaranteed.",
                      metadata=state["items"].get(name, {}).get("metadata", {}))
                 for name in state["names"]]
        if method == "recall":
            return RecallResponse(results=[RecallResult(**f) for f in facts])
        assert method == "reflect" and kwargs["include_facts"]
        return ReflectResponse(text="UNSUPPORTED",
                               based_on=ReflectBasedOn(memories=[ReflectFact(**f) for f in facts]))

    monkeypatch.setattr(adapter, "_request", request)
    return state


def test_unconfigured_defaults_and_local_search(client):
    assert client.get("/api/integrations").json()["hindsight"] == "unconfigured"
    assert client.post("/api/memory/sync", json={}).status_code == 503
    for route in ("reflect", "recall"):
        url = "/api/memory/" + route
        assert client.get(url, params={"q": "   "}).status_code == 422
        assert client.get(url, params={"q": "x" * 501}).status_code == 422
        outcome = client.get(url, params={"q": "  sandbox  "}).json()
        assert outcome["mode"] == "local" and outcome["query"] == "sandbox"
        assert outcome["notices"]
        if route == "reflect":
            assert outcome["reflection"] and outcome["sources"]["task_ids"]
        else:
            assert outcome["results"] and all(r["task_ids"] for r in outcome["results"])
    assert client.get("/api/memory/reflect", params={"q": "no_matching_outcomes"}).json()["reflection"] is None
    for l in client.get("/api/memory").json()["lessons"]:
        assert not l["task_ids"] and l["confidence"] is None


def test_sync_receipts_validate_and_persist(client, db, cloud):
    headers = {"Idempotency-Key": str(uuid4())}
    assert client.get("/api/integrations").json()["hindsight"] == "unverified"
    first = client.post("/api/memory/sync", headers=headers, json={})
    assert first.status_code == 200 and first.json()["stored"] == 50
    assert first.json()["skipped"] == 3 and first.json()["failed"] == 0
    assert len(cloud["calls"]) == 1 and cloud["calls"][0][0] == "retain_batch"
    assert client.post("/api/memory/sync", headers=headers, json={}).json() == first.json()
    second = client.post("/api/memory/sync", json={}).json()
    assert (second["stored"], second["skipped"]) == (0, 53)
    assert len(cloud["calls"]) == 1 and client.get("/api/integrations").json()["hindsight"] == "connected"
    for item in cloud["items"].values():
        r = json.loads(item["content"])["record"]
        assert r["status"] == "completed" and r["sprint_id"] and r["actual_days"]
        assert item["document_id"] == f"calibra-task-{r['id']}"
        assert item["update_mode"] == "replace"
    saved = db.scalars(select(Retention)).all()
    assert len(saved) == 50 and all(r.attempts == 1 and r.state == "stored" for r in saved)


@pytest.mark.parametrize("failure", ["partial", "timeout"])
def test_unconfirmed_sync_retried_with_stable_ids(client, db, cloud, failure):
    cloud["partial"] = failure == "partial"
    cloud["error"] = TimeoutError("secret-provider-information") if failure == "timeout" else None
    failed = client.post("/api/memory/sync", json={})
    assert failed.status_code == 503 and "secret-provider-information" not in failed.text
    assert client.get("/api/integrations").json()["hindsight"] == "degraded"
    rows = db.scalars(select(Retention)).all()
    assert len(rows) == 50 and all(r.state == "failed" for r in rows)
    db.commit()
    cloud.update(partial=False, error=None)
    assert client.post("/api/memory/sync", json={}).json()["stored"] == 50
    db.expire_all()
    assert all(r.state == "stored" and r.attempts == 2 for r in rows)


def test_recall_reflect_require_current_source_versions(client, cloud):
    client.post("/api/memory/sync", json={}).raise_for_status()
    cloud["names"] = ["unknown-forged-document"]
    assert client.get("/api/memory/recall").json()["results"] == []
    assert client.get("/api/memory/reflect").json()["reflection"] is None
    cloud["names"] = []
    assert client.get("/api/memory/recall").json()["notices"] == []
    cloud["names"] = ["calibra-task-1", "calibra-task-11"]
    recall = client.get("/api/memory/recall").json()
    assert recall["mode"] == "hindsight"
    assert sorted(r["task_ids"][0] for r in recall["results"]) == [1, 11]
    assert "UNSUPPORTED" not in str(recall)
    reflect = client.get("/api/memory/reflect").json()
    assert reflect["sources"]["task_ids"] == [1, 11] and "responsive rework" in reflect["reflection"]
    assert "UNSUPPORTED" not in str(reflect)
    cloud["items"]["calibra-task-1"]["metadata"]["version"] = "stale"
    assert [r["task_ids"] for r in client.get("/api/memory/recall").json()["results"]] == [[11]]


def test_plan_calls_recall_and_reflect_only_on_enabled_path(client, cloud):
    client.post("/api/memory/sync", json={}).raise_for_status()
    cloud["calls"].clear()
    cloud["names"] = ["calibra-task-1", "calibra-task-11"]
    task = client.get("/api/dashboard").json()["tasks"][0]
    body = {"tasks": [{k: task[k] for k in ("owner", "title", "task_type", "estimate_days")}]}
    off = client.post("/api/plan", json={**body, "memory_enabled": False}).json()
    assert off["memory_source"] == "off" and off["tasks"][0]["warnings"] == [] and not cloud["calls"]
    on = client.post("/api/plan", json=body).json()
    assert [m for m, _ in cloud["calls"]] == ["recall", "reflect"]
    assert on["memory_source"] == "hindsight" and on["tasks"][0]["warnings"]
    assert "UNSUPPORTED" not in str(on)
    cloud["error"] = TimeoutError("private-error")
    local = client.post("/api/plan", json=body).json()
    assert local["memory_source"] == "local" and local["notices"]
    assert local["adjusted_total_days"] == on["adjusted_total_days"]


def test_configuration_requires_explicit_destination_and_https(monkeypatch):
    monkeypatch.setenv("HINDSIGHT_API_KEY", "isolated")
    monkeypatch.setenv("HINDSIGHT_BASE_URL", "https://bank.invalid")
    monkeypatch.delenv("HINDSIGHT_BANK_ID", raising=False)
    assert HindsightGateway().status == "unconfigured"
    monkeypatch.setenv("HINDSIGHT_BANK_ID", "sandbox")
    monkeypatch.setenv("HINDSIGHT_BASE_URL", "http://insecure.invalid")
    adapter = HindsightGateway()
    assert adapter.status == "unavailable"
    with pytest.raises(memory.ProviderFailure):
        adapter.call("recall", query="test")


def test_groq_explanations(monkeypatch):
    plan = {"memory_enabled": True, "raw_total_days": 2, "adjusted_total_days": 4,
            "tasks": [{"title": "Disposable", "input_index": 0, "history": [{"id": 15}],
                       "sample_count": 1, "warnings": []}], "capacity_warnings": []}
    assert agent.explain_plan(plan)[1] == "local"
    monkeypatch.setenv("GROQ_API_KEY", "disposable")
    monkeypatch.setattr(agent, "_status_by_config", {})
    assert agent.status() == "unverified"

    def reply(content):
        return httpx.Response(200, request=httpx.Request("POST", "https://test.invalid"),
                              json={"choices": [{"message": {"content": content}}]})

    for invalid in ('{"ids":["history-0"],"claim":"99% more efficient"}',
                    '{"ids":["a sprint failed"]}', "malformed", '{"ids":[999]}'):
        monkeypatch.setattr(httpx, "post", lambda *a, **kw: reply(invalid))
        rendered, source = agent.explain_plan(plan)
        assert source == "local" and invalid not in rendered and agent.status() == "degraded"

    def timeout(*args, **kwargs):
        raise httpx.ReadTimeout("hidden credential")

    monkeypatch.setattr(httpx, "post", timeout)
    assert agent.explain_plan(plan)[1] == "local"
    monkeypatch.setattr(httpx, "post", lambda *a, **kw: reply('{"ids":["history-0"]}'))
    rendered, source = agent.explain_plan(plan)
    assert source == "groq" and agent.status() == "connected"
    assert "Supporting task IDs: 15" in rendered and "4 person-days" in rendered
