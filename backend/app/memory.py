"""SQLite is authoritative. Hindsight selects source documents; Python renders their facts."""
import re
from collections import defaultdict
from dataclasses import dataclass
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from pydantic import StringConstraints
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import agent, schemas
from .db import get_db
from .models import Lesson, LessonEvidence, Task
from .providers import ProviderFailure, Retention, canonical, digest, gateway
from .writes import Pending, mutate

router = APIRouter()
RECALL_QUERY = "recent sprint estimation patterns"
REFLECT_QUERY = "What recurring estimation lessons should inform the next sprint?"
Search = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
TASK_FIELDS = ("id", "sprint_id", "title", "owner", "task_type", "estimate_days",
               "actual_days", "slip_reason", "status")


def _tasks(db):
    records = db.scalars(select(Task).where(Task.status == "completed", Task.actual_days > 0,
                                            Task.estimate_days > 0).order_by(Task.id))
    return [{field: getattr(t, field) for field in TASK_FIELDS} for t in records]


def lesson_records(db):
    links = defaultdict(list)
    for lesson_id, task_id in db.execute(
        select(LessonEvidence.lesson_id, LessonEvidence.task_id).join(Task, Task.id == LessonEvidence.task_id)
        .where(Task.status == "completed", Task.actual_days.is_not(None)).order_by(LessonEvidence.task_id)
    ):
        links[lesson_id].append(task_id)
    return [{"id": row.id, "text": row.text, "source": row.source, "confidence": None,
             "task_ids": links[row.id]} for row in db.scalars(select(Lesson).order_by(Lesson.id))]


@dataclass
class Document:
    kind: str
    record: dict

    @property
    def name(self):
        return f"calibra-{self.kind}-{self.record['id']}"

    @property
    def content(self):
        return canonical({"source": "Calibra SQLite", "type": self.kind, "record": self.record})

    @property
    def version(self):
        return digest(self.content)

    def result(self):
        r = self.record
        if self.kind == "lesson":
            return {"text": r["text"], "type": "lesson", "lesson_ids": [r["id"]], "task_ids": r["task_ids"]}
        text = (f"{r['title']} (task {r['id']}, sprint {r['sprint_id']}, {r['owner']}, {r['task_type']}): "
                f"{r['estimate_days']:g} estimated and {r['actual_days']:g} actual person-days.")
        if r["slip_reason"]:
            text += f" Recorded reason: {r['slip_reason']}."
        return {"text": text, "type": "task", "task_ids": [r["id"]], "lesson_ids": []}


def documents(history, lessons):
    tasks = [Document("task", r) for r in history]
    known = {r["id"] for r in history}
    backed = [Document("lesson", r) for r in lessons if r["task_ids"] and set(r["task_ids"]) <= known]
    return {doc.name: doc for doc in tasks + backed}


def ledger_versions(db):
    return dict(db.execute(select(Retention.document, Retention.version).where(
        Retention.destination == gateway.destination, Retention.state == "stored")).all())


def _verified(facts, docs, versions):
    matches = {}
    for fact in facts or []:
        name = getattr(fact, "document_id", None)
        doc = docs.get(name)
        if doc and versions.get(name) == doc.version and (getattr(fact, "metadata", None) or {}).get("version") == doc.version:
            matches[name] = doc
    return [matches[k] for k in sorted(matches)]


def _item(doc):
    return {"content": doc.content, "document_id": doc.name, "context": "Verified Calibra SQLite source",
            "metadata": {"version": doc.version, "source_type": doc.kind, "source_id": str(doc.record["id"])},
            "tags": ["calibra"], "update_mode": "replace"}


def _deliver(docs):
    try:
        if len(docs) == 1:
            receipt = gateway.call("retain", **_item(docs[0]), retain_async=False)
        else:
            receipt = gateway.call("retain_batch", items=[_item(d) for d in docs], retain_async=False)
        if not (receipt.success and receipt.bank_id == gateway.bank and
                receipt.items_count == len(docs) and not receipt.var_async):
            raise ProviderFailure("Retention was not confirmed.")
    except ProviderFailure:
        if gateway.status not in {"unconfigured", "unavailable"}:
            gateway.status = "degraded"
        return "failed"
    return "stored"


def _record(db, doc, outcome):
    row = db.get(Retention, (gateway.destination, doc.name))
    if row is None:
        row = Retention(destination=gateway.destination, document=doc.name, attempts=0)
        db.add(row)
    row.attempts += 1
    # An ambiguous timeout must not erase another worker's confirmed receipt.
    if row.state != "stored" or row.version != doc.version or outcome == "stored":
        row.version, row.state = doc.version, outcome
    db.flush()


def _store(db, doc):
    row = db.get(Retention, (gateway.destination, doc.name))
    if row and row.state == "stored" and row.version == doc.version:
        return "skipped"
    outcome = _deliver([doc])
    _record(db, doc, outcome)
    return outcome


def _retain_one(db, kind, source_id):
    db.connection(execution_options={"sqlite_immediate": True})
    doc = documents(_tasks(db), lesson_records(db)).get(f"calibra-{kind}-{source_id}")
    if doc is None:
        return {"stored": False, "mode": "local", "warning": "No verified completed source for cloud retention."}
    outcome = _store(db, doc)
    db.commit()
    if outcome == "failed":
        if gateway.status == "unconfigured":
            return {"stored": False, "mode": "local",
                    "warning": "Hindsight is not configured. The record is kept in local memory only."}
        return {"stored": False, "mode": "local",
                "warning": "Cloud retention was not confirmed. Use Sync to retry; the local record is saved."}
    return {"stored": True, "mode": "hindsight"}


def retain_task(db, task_id):
    return _retain_one(db, "task", task_id)


def retain_lesson(db, lesson_id):
    return _retain_one(db, "lesson", lesson_id)


def local_search(query, docs):
    if query in (REFLECT_QUERY, RECALL_QUERY):
        return list(docs.values())
    words = set(re.findall(r"\w+", query.casefold())) - {
        "a", "the", "to", "and", "for", "of", "is", "what", "are", "in", "did", "how", "it"
    }
    ranked = []
    for doc in docs.values():
        r = doc.record
        body = " ".join(str(r.get(k) or "") for k in ("title", "task_type", "owner", "slip_reason", "text"))
        score = len(words & set(re.findall(r"\w+", body.casefold())))
        if score:
            ranked.append((-score, doc.name, doc))
    return [doc for _, _, doc in sorted(ranked)]


def _retrieve(method, query, docs, versions):
    if method == "recall":
        result = gateway.call(method, query=query, types=["world", "experience"], budget="low",
                              max_tokens=1500, tags=["calibra"], tags_match="all_strict")
        facts = result.results
    else:
        result = gateway.call(method, query=query,
                              context="Identify recurring blockers and relevant preventive lessons. Ground advice in source documents.",
                              budget="low", max_tokens=800, tags=["calibra"], tags_match="all_strict",
                              include_facts=True, exclude_mental_models=True)
        facts = getattr(result.based_on, "memories", None)
    selected = _verified(facts, docs, versions)
    notice = ["Hindsight returned source references that could not be verified."] if facts and not selected else []
    return selected, notice


def recommendations(docs):
    """Only group actual overruns with recorded reasons. Every clause has source IDs."""
    reasons = defaultdict(list)
    advice = []
    for doc in docs:
        r = doc.record
        if doc.kind == "lesson":
            advice.append((r["text"], r["task_ids"], [r["id"]]))
        elif r["slip_reason"] and r["actual_days"] > r["estimate_days"]:
            reasons[r["slip_reason"].strip()].append(r["id"])
    for reason, ids in sorted(reasons.items()):
        if len(ids) > 1:
            advice.append((f'Review “{reason}” before committing. It was recorded on overrunning tasks '
                           + ", ".join(map(str, sorted(ids))) + ".", sorted(ids), []))
    return advice


def planning_context(db, items, history, lessons, versions=None):
    docs = documents(history, lessons)
    warnings, lesson_ids = {}, {}
    notices = []
    if any(not l["task_ids"] for l in lessons):
        notices.append("Legacy lessons without verified task IDs are excluded from planning evidence.")
    # One draft request covers all rows and avoids per-row provider timeout multiplication.
    question = "Identify relevant blockers and preventive lessons for this draft: " + canonical([
        {k: r[k] for k in ("owner", "task_type", "title")} for r in items])
    if versions is None:
        versions = ledger_versions(db)
    cloud = {}
    reflected = set()
    for method in ("recall", "reflect"):
        try:
            selected, alerts = _retrieve(method, question, docs, versions)
            cloud.update({d.name: d for d in selected})
            if method == "reflect":
                reflected = {d.name for d in selected}
            notices.extend(alerts)
        except ProviderFailure as exc:
            notices.append(str(exc))
            break
    used_cloud = False
    for i, r in enumerate(items):
        matches = {t["id"] for t in history if t["owner"] == r["owner"] and
                   t["task_type"].casefold() == r["task_type"].casefold()}
        local = [d for d in docs.values() if matches.intersection(d.result()["task_ids"])]
        selected = [d for d in local if d.name in cloud]
        used_cloud |= bool(selected)
        # Give reflected sources precedence, then recalled sources, then the full local evidence.
        advice = recommendations([d for d in selected if d.name in reflected])
        advice.extend(recommendations(selected))
        advice.extend(recommendations(local))
        warnings[i] = list(dict.fromkeys(s for s, _, _ in advice))
        lesson_ids[i] = sorted({n for _, _, ids in advice for n in ids})
        for doc in selected:
            task = doc.record
            if (doc.kind == "task" and task["slip_reason"] and task["actual_days"] > task["estimate_days"]):
                warnings[i].append(f"Task {task['id']} recorded an overrun with reason: {task['slip_reason']}.")
    return {"warnings": warnings, "lesson_ids": lesson_ids, "notices": list(dict.fromkeys(notices)),
            "memory_source": "hindsight" if used_cloud else "local"}


@router.get("/api/integrations", response_model=schemas.Integrations)
def integrations():
    states = {"hindsight": gateway.status, "groq": agent.status()}
    return {**states, "mode": "hindsight" if gateway.status == "connected" else "local",
            "notices": [f"{name.capitalize()} is {s}." for name, s in states.items() if s != "connected"]}


@router.get("/api/memory", responses=schemas.errors(503), response_model=schemas.Memory)
def memory(db: Session = Depends(get_db)):
    tasks, lessons = _tasks(db), lesson_records(db)
    return {"mode": integrations()["mode"], "lessons": lessons,
            "layers": {"task_memory": len(tasks), "team_lessons": len(lessons),
                       "person_patterns": len({(t["owner"], t["task_type"].casefold()) for t in tasks})}}


def _search(db, query, method):
    docs = documents(_tasks(db), lesson_records(db))
    try:
        selected, alerts = _retrieve(method, query, docs, ledger_versions(db))
        return selected, "hindsight", alerts
    except ProviderFailure as exc:
        return local_search(query, docs), "local", [str(exc)]


@router.get("/api/memory/recall", responses=schemas.errors(422, 503), response_model=schemas.Recall)
def recall(q: Annotated[Search, Query()] = RECALL_QUERY, db: Session = Depends(get_db)):
    docs, mode, notices = _search(db, q, "recall")
    return {"query": q, "results": [doc.result() for doc in docs], "mode": mode, "notices": notices}


@router.get("/api/memory/reflect", responses=schemas.errors(422, 503), response_model=schemas.Reflect)
def reflect(q: Annotated[Search, Query()] = REFLECT_QUERY, db: Session = Depends(get_db)):
    docs, mode, notices = _search(db, q, "reflect")
    advice = recommendations(docs)
    return {"query": q, "reflection": " ".join(s for s, _, _ in advice) or None, "mode": mode,
            "sources": {"lesson_ids": sorted({n for _, _, ids in advice for n in ids}),
                        "task_ids": sorted({n for _, ids, _ in advice for n in ids})}, "notices": notices}


@router.post("/api/memory/sync", responses=schemas.errors(409, 422, 503), response_model=schemas.Sync)
def sync(body: schemas.Empty, db: Session = Depends(get_db),
         key: Annotated[UUID | None, Header(alias="Idempotency-Key")] = None):
    def prepare():
        if gateway.status == "unconfigured":
            raise HTTPException(503, "Hindsight requires a key, explicit bank ID and HTTPS endpoint.")
        tasks, lessons = _tasks(db), lesson_records(db)
        docs = documents(tasks, lessons)
        unsupported = len(tasks) + len(lessons) - len(docs)
        versions = ledger_versions(db)
        pending = [d for d in docs.values() if versions.get(d.name) != d.version]
        result = {"stored": 0, "skipped": unsupported + len(docs) - len(pending), "failed": 0,
                  "notices": ["Skipped lessons without verifiable source tasks."] if unsupported else []}
        if not pending:
            return result
        # Persist the exact authorized content before releasing the SQLite write lock.
        result["destination"] = gateway.destination
        result["documents"] = [{"kind": d.kind, "record": d.record} for d in pending]
        return Pending(result, [])

    def deliver(db, prepared, _):
        if prepared["destination"] != gateway.destination:
            raise HTTPException(409, "Memory destination changed. Start a new synchronization.")
        result = {k: prepared[k] for k in ("stored", "skipped", "failed", "notices")}
        docs = [Document(**record) for record in prepared["documents"]]
        versions = ledger_versions(db)
        db.commit()
        pending = [doc for doc in docs if versions.get(doc.name) != doc.version]
        result["stored"] = len(docs) - len(pending)
        for pos in range(0, len(pending), 50):
            batch = pending[pos:pos + 50]
            outcome = _deliver(batch)
            db.connection(execution_options={"sqlite_immediate": True})
            for doc in batch:
                _record(db, doc, outcome)
            db.commit()
            result[outcome] += len(batch)
            if outcome == "failed":
                result["notices"] = [*result["notices"], "Cloud retention was not confirmed. A new sync retries pending documents."]
                break
        return result

    result = mutate(db, key, "/api/memory/sync", {}, prepare, deliver)
    if result["failed"] and not result["stored"]:
        raise HTTPException(503, "Hindsight retention failed. Verified local records remain available.")
    return result
