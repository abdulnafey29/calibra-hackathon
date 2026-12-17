import logging
import os
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from . import intelligence, memory, schemas, writes
from .db import get_db
from .estimation import days_sum
from .models import Sprint, Task, TeamMember
from .seed import seed


@asynccontextmanager
async def lifespan(app):
    seed()
    yield


app = FastAPI(title="Calibra API", version="1.0.0", lifespan=lifespan)
origins = os.getenv("ALLOWED_FRONTEND_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[origin.strip() for origin in origins.split(",") if origin.strip()],
    allow_methods=["GET", "POST"], allow_headers=["Content-Type", "Idempotency-Key"],
)


@app.exception_handler(RequestValidationError)
async def invalid_request(request: Request, exc: RequestValidationError):
    # Avoid echoing arbitrary request content or unserializable NaN values.
    return JSONResponse({"detail": [
        {key: error[key] for key in ("loc", "type", "msg")} for error in exc.errors()
    ]}, status_code=422)


@app.exception_handler(SQLAlchemyError)
async def unavailable_storage(request: Request, exc: SQLAlchemyError):
    logging.getLogger("calibra.storage").error(
        "database_operation_failed", extra={"method": request.method, "route": request.scope.get("route").path}
    )
    return JSONResponse({"detail": "Required database operation could not be completed."}, status_code=503)


@app.get("/api/health", response_model=schemas.HealthCheck)
def health():
    return {"status": "ok", "service": "calibra-api"}


@app.get("/api/dashboard", responses=schemas.errors(503), response_model=schemas.Dashboard)
def dashboard(db: Session = Depends(get_db)):
    tasks = db.query(Task).order_by(Task.id).all()
    sprints = db.query(Sprint).order_by(Sprint.id).all()
    completed = [task for task in tasks if task.status == "completed" and task.actual_days is not None]

    def totals(rows):
        # Decimal addition of the stored values avoids binary artifacts such as 40.699999999999996.
        return dict(estimated_days=days_sum(task.estimate_days for task in rows),
                    actual_days=days_sum(task.actual_days for task in rows),
                    completed_tasks=len(rows))

    metrics = totals(completed)
    estimated = metrics["estimated_days"]
    actual = metrics["actual_days"]
    metrics.update(total_tasks=len(tasks), sprint_count=len(sprints),
                   portfolio_accuracy=round(max(0, 100 - 100 * abs(actual-estimated)/estimated), 1) if estimated else None)
    by_sprint = {sprint.id: [] for sprint in sprints}
    for task in completed:
        by_sprint[task.sprint_id].append(task)
    return dict(team=db.query(TeamMember).order_by(TeamMember.id).all(), tasks=tasks, sprints=sprints,
                metrics=metrics, sprint_totals=[dict(sprint_id=sid, **totals(rows)) for sid, rows in by_sprint.items()])


for router in (intelligence.router, memory.router, writes.router):
    app.include_router(router)
