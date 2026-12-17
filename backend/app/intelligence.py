"""Planning, capacity and chronological evaluation endpoints."""
import hashlib
import json
from collections import defaultdict, deque
from decimal import Decimal
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path
from sqlalchemy import JSON, String, select
from sqlalchemy.dialects.sqlite import insert
from sqlalchemy.orm import Mapped, Session, mapped_column

from . import agent, memory, schemas
from .db import Base, get_db
from .estimation import (
    LIMITATION, calibrate_plan, days_sum, group_history, loads, prediction, profiles, task_record,
)
from .models import Completion, Sprint, Task, TeamMember

router = APIRouter(prefix="/api")
Database = Annotated[Session, Depends(get_db)]
ESTIMATOR_VERSION = "owner-category-median-v1"


class PlanContext(Base):
    __tablename__ = "plan_contexts"
    snapshot_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    payload: Mapped[dict] = mapped_column(JSON)


def history_query():
    return select(Task).where(Task.status == "completed", Task.estimate_days > 0,
                              Task.actual_days > 0).order_by(Task.id)


def read_inputs(req, db):
    items = [task.model_dump() for task in req.tasks]
    capacities = dict(db.execute(select(TeamMember.name, TeamMember.capacity_days)).all())
    for item in items:
        if item["owner"] not in capacities:
            raise HTTPException(400, "Unknown team member")
    return items, capacities


def snapshot(db, items, capacities):
    history = db.scalars(history_query()).all()
    lessons = memory.lesson_records(db)
    normalized = [dict(item, task_type=item["task_type"].casefold()) for item in items]
    versions = memory.ledger_versions(db)
    destination = memory.gateway.destination
    configured = memory.gateway.status != "unconfigured"
    content = json.dumps([ESTIMATOR_VERSION, normalized, capacities,
                          [task_record(t) for t in history], lessons, destination, configured, versions],
                         sort_keys=True, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    key = hashlib.sha256(content.encode()).hexdigest()
    return key, history, lessons, versions


def base_plan(items, capacities, history, enabled):
    result = calibrate_plan(items, history, memory_enabled=enabled)
    for row in result["tasks"]:
        row["history"] = [task_record(task) for task in row["history"]]
    workload = loads(result["tasks"], capacities)
    result.update(capacity_by_owner=workload, capacity_warnings=[
        f"{r['owner']} has {r['planned_days']:g} person-days planned against "
        f"{r['capacity_days']:g} available." for r in workload if r["over_capacity"]
    ], memory_source="local" if enabled else "off", notices=[],
        explanation_source="local",
        explanation=f"Submitted workload totals {result['raw_total_days']:g} person-days.")
    return result


def contextualize(result, context):
    # SQLite JSON serializes integer mapping keys to strings.
    for row in result["tasks"]:
        key = str(row["input_index"])
        for field in ("lesson_ids", "warnings"):
            mapping = context[field]
            row[field] = mapping.get(key, mapping.get(row["input_index"], []))
    result.update(memory_source=context["memory_source"], notices=[LIMITATION, *context["notices"]])
    result["explanation"], result["explanation_source"] = agent.explain_plan(result)
    return result


@router.get("/calibration", responses=schemas.errors(503), response_model=schemas.Calibration)
def calibration(db: Database):
    return profiles(db.scalars(history_query()))


@router.post("/plan", responses=schemas.errors(400, 422, 503), response_model=schemas.Plan)
def plan(req: schemas.PlanRequest, db: Database):
    items, capacities = read_inputs(req, db)
    if not req.memory_enabled:
        return base_plan(items, capacities, [], False)
    _, history, lessons, versions = snapshot(db, items, capacities)
    result = base_plan(items, capacities, history, True)
    history = [task_record(t) for t in history]
    db.commit()
    context = memory.planning_context(db, items, history, lessons, versions=versions)
    return contextualize(result, context)


@router.post("/plan/compare", responses=schemas.errors(400, 422, 503), response_model=schemas.Compare)
def compare(req: schemas.CompareRequest, db: Database):
    items, capacities = read_inputs(req, db)
    key, history, lessons, versions = snapshot(db, items, capacities)
    off = base_plan(items, capacities, [], False)
    on = base_plan(items, capacities, history, True)
    history = [task_record(t) for t in history]
    context = db.scalar(select(PlanContext.payload).where(PlanContext.snapshot_id == key))
    db.commit()
    if context is None:
        context = memory.planning_context(db, items, history, lessons, versions=versions)
        # Finish any ledger reads before starting the atomic first-writer-wins cache insert.
        db.commit()
        db.execute(insert(PlanContext).values(snapshot_id=key, payload=context)
                   .on_conflict_do_nothing(index_elements=["snapshot_id"]))
        context = db.scalar(select(PlanContext.payload).where(PlanContext.snapshot_id == key))
        db.commit()
    on = contextualize(on, context)
    return dict(snapshot_id=key, off=off, on=on,
                delta_days=days_sum([on["adjusted_total_days"], -off["adjusted_total_days"]]),
                delta_percent=on["overage_percent"])


def error_metrics(rows):
    original = [Decimal(str(r["original_error_days"])) for r in rows]
    calibrated = [Decimal(str(r["calibrated_error_days"])) for r in rows]
    n = len(rows)
    baseline, new = sum(original) / n, sum(calibrated) / n
    return dict(evaluated=n, improved=sum(a > b for a, b in zip(original, calibrated)),
                unchanged=sum(a == b for a, b in zip(original, calibrated)),
                worse=sum(a < b for a, b in zip(original, calibrated)),
                original_mae_days=float(round(baseline, 2)),
                calibrated_mae_days=float(round(new, 2)),
                error_reduction_percent=float(round(100 * (baseline - new) / baseline, 1))
                if baseline else None)


@router.get("/replay/{sprint_id}", responses=schemas.errors(404, 409, 422, 503), response_model=schemas.Replay)
def replay(sprint_id: Annotated[int, Path(gt=0)], db: Database):
    sprint = db.get(Sprint, sprint_id)
    if sprint is None:
        raise HTTPException(404, "Sprint not found")
    if sprint.status != "completed":
        raise HTTPException(409, "Replay requires a completed sprint")
    target_order = db.scalar(select(Completion.sequence).where(Completion.sprint_id == sprint_id))
    earlier = []
    if target_order is not None:
        earlier = list(db.scalars(select(Completion.sprint_id).join(Sprint, Sprint.id == Completion.sprint_id)
                                  .where(Sprint.status == "completed", Completion.sequence < target_order)
                                  .order_by(Completion.sequence)))
    training = db.scalars(history_query().where(Task.sprint_id.in_(earlier))).all()
    groups = group_history(training)
    limitations = ["The supplied five historical sprints contain synthetic demonstration data. "
                   "Replay uses only local records from earlier completed sprints."]
    reply = dict(sprint_id=sprint_id, training_sprint_ids=earlier, rows=[], metrics=None,
                 status="insufficient_history", limitations=limitations)
    if not groups:
        limitations.append("No eligible earlier task outcomes with verified completion order.")
        return reply

    # The projection deliberately excludes target outcomes. Actuals are fetched only after
    # every prediction and its supporting records have been fixed.
    targets = db.execute(select(Task.id, Task.owner, Task.task_type, Task.estimate_days)
                         .where(Task.sprint_id == sprint_id, Task.status == "completed",
                                Task.estimate_days > 0).order_by(Task.id)).all()
    predictions = {}
    for task_id, owner, kind, original in targets:
        records = groups.get((owner, kind.casefold()), [])
        predicted, _ = prediction(original, records)
        predictions[task_id] = (original, predicted, [t.id for t in records])
    actuals = dict(db.execute(select(Task.id, Task.actual_days)
                              .where(Task.sprint_id == sprint_id, Task.actual_days > 0)).all())
    rows = reply["rows"]
    for task_id, (original, predicted, ids) in predictions.items():
        if task_id in actuals:
            actual = actuals[task_id]
            rows.append(dict(task_id=task_id, original_days=original, predicted_days=predicted,
                             actual_days=actual, original_error_days=abs(days_sum([original, -actual])),
                             calibrated_error_days=abs(days_sum([predicted, -actual])),
                             evidence_task_ids=ids))
    if rows:
        reply.update(status="ready", metrics=error_metrics(rows))
        if any(len(r["evidence_task_ids"]) < 2 for r in rows):
            limitations.append("Predictions with fewer than two historical matches use the original estimate.")
    else:
        limitations.append("The selected sprint has no eligible recorded outcomes.")
    if len(predictions) > len(rows):
        limitations.append("Tasks without a positive recorded outcome were excluded from evaluation.")
    return reply


def validate_constraints(constraints, count):
    by_index = {row.input_index: row for row in constraints}
    if len(constraints) != count or set(by_index) != set(range(count)):
        raise HTTPException(422, "Supply exactly one constraint for each input index")
    dependents = defaultdict(set)
    indegrees = {}
    for index, row in by_index.items():
        deps = row.depends_on or []
        if len(set(deps)) != len(deps) or index in deps or any(d not in by_index for d in deps):
            raise HTTPException(422, "Dependencies must be distinct, valid indices of other tasks")
        indegrees[index] = len(deps)
        for dep in deps:
            dependents[dep].add(index)
    queue = deque(index for index in by_index if not indegrees[index])
    visited = 0
    while queue:
        visited += 1
        for child in dependents[queue.popleft()]:
            indegrees[child] -= 1
            if not indegrees[child]:
                queue.append(child)
    if visited != count:
        raise HTTPException(422, "Circular dependency")
    return by_index, dependents


@router.post("/rescue", responses=schemas.errors(400, 409, 422, 503), response_model=schemas.Rescue)
def rescue(req: schemas.RescueRequest, db: Database):
    items, capacities = read_inputs(req, db)
    constraints, dependents = validate_constraints(req.constraints, len(items))
    key, history, _, _ = snapshot(db, items, capacities)
    if req.snapshot_id != key:
        raise HTTPException(409, "The comparison snapshot has changed. Run a fresh comparison.")
    rows = calibrate_plan(items, history)["tasks"]
    before = loads(rows, capacities)
    after, deferrals, deferred, notices = before, [], set(), []
    if any(None in (c.priority, c.protected, c.depends_on) for c in constraints.values()):
        notices.append("Supply priority, dependency indices and protected status for every task.")
    else:
        candidates = sorted(
            (i for i, c in constraints.items() if not c.protected and c.priority in ("low", "medium")),
            key=lambda i: (constraints[i].priority != "low", -rows[i]["adjusted_estimate_days"], i))
        while True:
            overloaded = {load["owner"] for load in after if load["over_capacity"]}
            candidate = next((i for i in candidates if i not in deferred and rows[i]["owner"] in overloaded
                              and rows[i]["adjusted_estimate_days"] > 0 and dependents[i] <= deferred), None)
            if candidate is None:
                break
            row = rows[candidate]
            deferred.add(candidate)
            deferrals.append(dict(input_index=candidate, freed_days=row["adjusted_estimate_days"],
                                  reason=f"{constraints[candidate].priority.capitalize()} priority; "
                                  f"{row['owner']} exceeds capacity and no retained task depends on this item."))
            after = loads(rows, capacities, deferred)
    remaining = [load["owner"] for load in after if load["over_capacity"]]
    if remaining and not notices:
        notices.append("Eligible deferrals cannot resolve the remaining overload.")
    return dict(snapshot_id=key, before=before, after=after, deferrals=deferrals,
                remaining_overloaded=remaining, notices=notices)
