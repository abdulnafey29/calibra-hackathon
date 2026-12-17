"""Transactional local workflow, with post-commit delivery of verified outcomes."""
from collections import defaultdict
from dataclasses import dataclass
import hashlib
import json
import logging
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Path
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import schemas
from .db import get_db
from .models import Completion, Lesson, LessonEvidence, Mutation, Sprint, Task, TeamMember


logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api")
DB = Annotated[Session, Depends(get_db)]
Key = Annotated[UUID | None, Header(alias="Idempotency-Key")]
PositiveID = Annotated[int, Path(gt=0)]


@dataclass
class Pending:
    """A durable continuation saved in the same transaction as the outcome."""

    result: dict
    source_ids: list[int]


def _write_transaction(db):
    db.connection(execution_options={"sqlite_immediate": True})


def mutate(db, key, route, payload, operation, after_commit=None):
    """Execute a mutation once. An interrupted retention step resumes on retry."""
    key = str(key) if key is not None else None
    encoded = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    digest = hashlib.sha256(encoded.encode()).hexdigest()
    try:
        _write_transaction(db)
        prior = db.get(Mutation, key) if key else None
        if prior:
            if (prior.route, prior.request_hash) != (route, digest):
                raise HTTPException(409, "Idempotency key already used for a different request")
            stored = prior.result
        else:
            result = operation()
            if isinstance(result, Pending):
                stored = {"_pending_sources": result.source_ids, "_result": result.result}
            else:
                stored = result
            if key:
                db.add(Mutation(key=key, route=route, request_hash=digest, result=stored))
        db.commit()
        if "_pending_sources" not in stored:
            return stored

        # Provider document IDs and the delivery ledger deduplicate concurrent
        # deliveries. The local outcome is already visible, even after a crash.
        result = after_commit(db, stored["_result"], stored["_pending_sources"])
        db.commit()
        if key:
            _write_transaction(db)
            prior = db.get(Mutation, key, populate_existing=True)
            if "_pending_sources" in prior.result:
                prior.result = result
            else:
                result = prior.result
            db.commit()
        return result
    except Exception:
        db.rollback()
        raise


def _sprint(db, sprint_id):
    sprint = db.get(Sprint, sprint_id)
    if sprint is None:
        raise HTTPException(404, "Sprint not found")
    return sprint


def _active(sprint):
    if sprint.status != "active":
        raise HTTPException(409, "Sprint is completed")


def _sprint_result(sprint):
    return {"id": sprint.id, "name": sprint.name, "status": sprint.status}


@router.post("/sprints", responses=schemas.errors(409, 422, 503), response_model=schemas.Sprint, status_code=201)
def create_sprint(req: schemas.SprintCreate, db: DB, key: Key = None):
    def insert():
        if db.scalar(select(Sprint.id).where(func.lower(Sprint.name) == func.lower(req.name))):
            raise HTTPException(409, "Sprint name already exists")
        sprint = Sprint(name=req.name, status="active")
        db.add(sprint)
        db.flush()
        return _sprint_result(sprint)

    return mutate(db, key, "/api/sprints", req.model_dump(), insert)


@router.post("/tasks", responses=schemas.errors(400, 404, 409, 422, 503), response_model=schemas.CreatedTask)
def create_task(req: schemas.TaskCreate, db: DB, key: Key = None):
    def insert():
        _active(_sprint(db, req.sprint_id))
        if db.scalar(select(TeamMember.id).where(TeamMember.name == req.owner)) is None:
            raise HTTPException(400, "Unknown team member")
        task = Task(**req.model_dump(), status="planned")
        db.add(task)
        db.flush()
        return {"id": task.id, "status": task.status}

    return mutate(db, key, "/api/tasks", req.model_dump(), insert)


def _deliver_task(db, result, ids):
    from .memory import retain_task

    try:
        receipt = retain_task(db, ids[0])
    except Exception:
        db.rollback()
        logger.warning("task_retention_unconfirmed", extra={"task_id": ids[0]})
        receipt = {"stored": False, "mode": "local",
                   "warning": "Task saved locally. Cloud retention could not be confirmed."}
    return {**result, "memory": receipt}


@router.post("/tasks/{task_id}/close", responses=schemas.errors(404, 409, 422, 503), response_model=schemas.ClosedTask,
             response_model_exclude_unset=True)
def close_task(task_id: PositiveID, req: schemas.TaskClose, db: DB, key: Key = None):
    def close():
        task = db.get(Task, task_id)
        if task is None:
            raise HTTPException(404, "Task not found")
        if task.status != "planned":
            raise HTTPException(409, "Task has already been closed")
        _active(_sprint(db, task.sprint_id))
        reason = (req.slip_reason or "").strip() or None
        if req.actual_days > task.estimate_days and not reason:
            raise HTTPException(422, "A delay reason is required when actual effort exceeds the estimate")
        task.status = "completed"
        task.actual_days = req.actual_days
        task.slip_reason = reason
        return Pending({"id": task.id, "status": task.status}, [task.id])

    return mutate(db, key, f"/api/tasks/{task_id}/close", req.model_dump(), close, _deliver_task)


@router.post("/sprints/{sprint_id}/complete", responses=schemas.errors(404, 409, 422, 503), response_model=schemas.Sprint)
def complete_sprint(sprint_id: PositiveID, req: schemas.Empty, db: DB, key: Key = None):
    def complete():
        sprint = _sprint(db, sprint_id)
        _active(sprint)
        statuses = db.scalars(select(Task.status).where(Task.sprint_id == sprint_id)).all()
        if not statuses or any(status != "completed" for status in statuses):
            raise HTTPException(409, "Complete every task in a nonempty sprint first")
        last = db.scalar(select(func.max(Completion.sequence))) or 0
        db.add(Completion(sprint_id=sprint_id, sequence=last + 1))
        sprint.status = "completed"
        return _sprint_result(sprint)

    return mutate(db, key, f"/api/sprints/{sprint_id}/complete", req.model_dump(), complete)


def _observations(tasks):
    """Group actual overruns and repeated directional errors within each sprint."""
    blockers = defaultdict(list)
    patterns = defaultdict(list)
    for task in tasks:
        category = task.task_type.strip().casefold()
        reason = " ".join((task.slip_reason or "").split())
        if task.actual_days > task.estimate_days:
            direction = "exceeded"
            if reason:
                blockers[task.sprint_id, category, reason.casefold()].append(task)
        elif task.actual_days < task.estimate_days:
            direction = "fell below"
        else:
            continue
        patterns[task.sprint_id, category, direction].append(task)

    for (sprint_id, _, _), rows in blockers.items():
        task = rows[0]
        reason = " ".join(task.slip_reason.split())
        yield (sprint_id, f'{task.task_type} work exceeded its estimate with the recorded reason '
               f'“{reason}”. Check whether this condition applies before committing similar work.', rows)
    for (sprint_id, _, direction), rows in patterns.items():
        if len(rows) >= 2:
            yield (sprint_id, f'Actual effort repeatedly {direction} the original estimate for '
                   f'{rows[0].task_type} work. Review these outcomes before estimating similar tasks.', rows)


def _meaning(text):
    return " ".join(text.split()).casefold()


def _source_label(db, lesson_id):
    """Name every sprint whose records support the lesson, in completion order."""
    names = db.execute(
        select(Sprint.name).join(Task, Task.sprint_id == Sprint.id)
        .join(LessonEvidence, LessonEvidence.task_id == Task.id)
        .outerjoin(Completion, Completion.sprint_id == Sprint.id)
        .where(LessonEvidence.lesson_id == lesson_id)
        .group_by(Sprint.id, Sprint.name).order_by(Completion.sequence, Sprint.id)).scalars().all()
    if len(names) == 1:
        return f"{names[0]} retrospective"
    label = f"{', '.join(names)} retrospective"
    return label if len(label) <= 120 else f"{len(names)} sprint retrospectives"


def _deliver_lessons(db, result, ids):
    from .memory import retain_lesson

    for lesson_id in ids:
        try:
            retain_lesson(db, lesson_id)
        except Exception:
            # The provider adapter tracks attempted deliveries; explicit sync
            # can also discover and deliver any local source missing a receipt.
            db.rollback()
            logger.warning("lesson_retention_unconfirmed", extra={"lesson_id": lesson_id})
    return result


@router.post("/retrospective", responses=schemas.errors(404, 409, 422, 503), response_model=schemas.Retro)
def retrospective(db: DB, req: schemas.RetroRequest | None = None, key: Key = None):
    def generate():
        query = select(Task).where(Task.status == "completed", Task.actual_days > 0,
                                   Task.estimate_days > 0)
        if req is not None:
            _sprint(db, req.sprint_id)
            query = query.where(Task.sprint_id == req.sprint_id)
        created = []
        changed = []
        # Deduplicate by meaning: one generated lesson per normalized text, whichever sprint
        # first produced it. Later sprints add their evidence instead of storing a copy.
        # Legacy (supplied) lessons are never merged into or relabelled.
        generated = {}
        for lesson in db.scalars(select(Lesson).where(Lesson.source.like("%retrospective")).order_by(Lesson.id)):
            generated.setdefault(_meaning(lesson.text), lesson)
        for sprint_id, text, rows in _observations(db.scalars(query.order_by(Task.id))):
            lesson = generated.get(_meaning(text))
            if lesson is None:
                lesson = Lesson(text=text, source=f"Sprint {sprint_id} retrospective", confidence=None)
                db.add(lesson)
                db.flush()
                generated[_meaning(text)] = lesson
                created.append(text)
            linked = set(db.scalars(select(LessonEvidence.task_id)
                                    .where(LessonEvidence.lesson_id == lesson.id)))
            missing = [row.id for row in rows if row.id not in linked]
            if missing:
                db.add_all([LessonEvidence(lesson_id=lesson.id, task_id=task_id)
                            for task_id in missing])
                db.flush()
                lesson.source = _source_label(db, lesson.id)
                if lesson.id not in changed:
                    changed.append(lesson.id)
        db.flush()
        result = {"new_lessons": created, "lesson_count": db.scalar(select(func.count(Lesson.id)))}
        return Pending(result, changed) if changed else result

    return mutate(db, key, "/api/retrospective", req.model_dump() if req else None,
                  generate, _deliver_lessons)
