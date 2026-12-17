"""Wire types for the Calibra v1 API."""
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

Id = Annotated[int, Field(strict=True, gt=0)]
Index = Annotated[int, Field(strict=True, ge=0)]
Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=160)]
Category = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)]
Effort = Annotated[float, Field(strict=True, gt=0, le=90, allow_inf_nan=False)]
Mode = Literal["local", "hindsight"]
Health = Literal["connected", "unconfigured", "unverified", "degraded", "unavailable"]


class Wire(BaseModel):
    model_config = ConfigDict(from_attributes=True, allow_inf_nan=False)


class Request(Wire):
    model_config = ConfigDict(extra="forbid")


class Empty(Request):
    pass


class HealthCheck(Wire):
    status: Literal["ok"]
    service: Literal["calibra-api"]


class Member(Wire):
    name: str
    role: str
    capacity_days: float


class Sprint(Wire):
    id: Id
    name: str
    status: Literal["active", "completed"]


class SprintCreate(Request):
    name: Name


class Input(Request):
    title: Title
    owner: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
    task_type: Category
    estimate_days: Effort


class TaskCreate(Input):
    sprint_id: Id


class Task(Wire):
    title: str
    owner: str
    task_type: str
    estimate_days: float
    id: Id
    sprint_id: Id
    status: Literal["planned", "completed"]
    actual_days: float | None
    slip_reason: str | None


class TaskClose(Request):
    actual_days: Annotated[float, Field(strict=True, gt=0, le=365)]
    slip_reason: Annotated[str, StringConstraints(strip_whitespace=True)] = ""


class Receipt(Wire):
    stored: bool
    mode: Mode
    warning: str = Field(default_factory=str)


class CreatedTask(Wire):
    id: Id
    status: Literal["planned"]


class ClosedTask(Wire):
    id: Id
    status: Literal["completed"]
    memory: Receipt


class RetroRequest(Request):
    sprint_id: Id


class Retro(Wire):
    new_lessons: list[str]
    lesson_count: int


class Lesson(Wire):
    id: Id
    text: str
    source: str
    confidence: float | None
    task_ids: list[Id]


class Source(Wire):
    task_ids: list[Id]
    lesson_ids: list[Id]


class Metrics(Wire):
    completed_tasks: int
    total_tasks: int
    sprint_count: int
    portfolio_accuracy: float | None
    estimated_days: float
    actual_days: float


class SprintTotal(Wire):
    sprint_id: Id
    estimated_days: float
    actual_days: float
    completed_tasks: int


class Dashboard(Wire):
    team: list[Member]
    sprints: list[Sprint]
    tasks: list[Task]
    metrics: Metrics
    sprint_totals: list[SprintTotal]


class Profile(Wire):
    owner: str | None
    task_type: str | None
    factor: float
    sample_count: int
    confidence: Literal["Low", "Medium", "High"]
    task_ids: list[Id]


class Calibration(Wire):
    profiles: list[Profile]
    by_owner: list[Profile]
    by_category: list[Profile]
    limitations: list[str]


class CompareRequest(Request):
    tasks: Annotated[list[Input], Field(min_length=1)]


class PlanRequest(CompareRequest):
    memory_enabled: Annotated[bool, Field(strict=True)] = True


class Load(Wire):
    owner: str
    planned_days: float
    capacity_days: float
    over_capacity: bool


class Row(Wire):
    input_index: Index
    title: str
    owner: str
    task_type: str
    raw_estimate_days: float
    adjusted_estimate_days: float
    calibration_factor: float
    sample_count: int
    evidence: str
    history: list[Task]
    lesson_ids: list[Id]
    warnings: list[str]


class Plan(Wire):
    tasks: list[Row]
    raw_total_days: float
    adjusted_total_days: float
    overage_percent: float
    memory_enabled: bool
    capacity_by_owner: list[Load]
    capacity_warnings: list[str]
    explanation: str
    explanation_source: Literal["local", "groq"]
    memory_source: Literal["off", "local", "hindsight"]
    notices: list[str]


class Compare(Wire):
    snapshot_id: str
    off: Plan
    on: Plan
    delta_days: float
    delta_percent: float


class Integrations(Wire):
    hindsight: Health
    groq: Health
    mode: Mode
    notices: list[str]


class Layers(Wire):
    task_memory: int
    person_patterns: int
    team_lessons: int


class Memory(Wire):
    mode: Mode
    layers: Layers
    lessons: list[Lesson]


class SearchResult(Source):
    text: str
    type: str


class Recall(Wire):
    mode: Mode
    query: str
    results: list[SearchResult]
    notices: list[str]


class Reflect(Wire):
    mode: Mode
    query: str
    reflection: str | None
    sources: Source
    notices: list[str]


class Sync(Wire):
    stored: int
    skipped: int
    failed: int
    notices: list[str]


class ReplayRow(Wire):
    task_id: Id
    original_days: float
    predicted_days: float
    actual_days: float
    original_error_days: float
    calibrated_error_days: float
    evidence_task_ids: list[Id]


class ReplayMetrics(Wire):
    evaluated: int
    improved: int
    unchanged: int
    worse: int
    original_mae_days: float
    calibrated_mae_days: float
    error_reduction_percent: float | None


class Replay(Wire):
    sprint_id: Id
    training_sprint_ids: list[Id]
    status: Literal["ready", "insufficient_history"]
    rows: list[ReplayRow]
    metrics: ReplayMetrics | None
    limitations: list[str]


class Constraint(Request):
    input_index: Index
    priority: Literal["low", "medium", "high"] | None
    depends_on: list[Index] | None
    protected: Annotated[bool, Field(strict=True)] | None


class RescueRequest(CompareRequest):
    snapshot_id: str
    constraints: list[Constraint]


class Deferral(Wire):
    input_index: Index
    reason: str
    freed_days: float


class Rescue(Wire):
    snapshot_id: str
    before: list[Load]
    after: list[Load]
    deferrals: list[Deferral]
    remaining_overloaded: list[str]
    notices: list[str]


class AppError(Wire):
    detail: str


class ValidationIssue(Wire):
    loc: list[str | int]
    msg: str
    type: str


class InvalidRequest(Wire):
    detail: str | list[ValidationIssue]


def errors(*statuses):
    descriptions = {400: "Unknown team member", 404: "Resource does not exist",
                    409: "Conflicting write, closed state or stale snapshot",
                    422: "Invalid field or business constraint", 503: "Required storage or provider unavailable"}
    return {status: {"model": InvalidRequest if status == 422 else AppError,
                     "description": descriptions[status]} for status in statuses}
