from sqlalchemy import String, Float, Integer, JSON, Text, ForeignKey
from sqlalchemy.orm import Mapped, mapped_column
from .db import Base

class TeamMember(Base):
    __tablename__ = "team_members"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(80), unique=True)
    role: Mapped[str] = mapped_column(String(80))
    capacity_days: Mapped[float] = mapped_column(Float, default=10)

class Sprint(Base):
    __tablename__ = "sprints"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(40), unique=True)
    status: Mapped[str] = mapped_column(String(20), default="completed")

class Task(Base):
    __tablename__ = "tasks"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    sprint_id: Mapped[int] = mapped_column(ForeignKey("sprints.id"))
    title: Mapped[str] = mapped_column(String(160))
    owner: Mapped[str] = mapped_column(String(80))
    task_type: Mapped[str] = mapped_column(String(40))
    estimate_days: Mapped[float] = mapped_column(Float)
    actual_days: Mapped[float | None] = mapped_column(Float, nullable=True)
    slip_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(20), default="completed")

class Lesson(Base):
    __tablename__ = "lessons"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    text: Mapped[str] = mapped_column(Text)
    source: Mapped[str] = mapped_column(String(120), default="retrospective")
    confidence: Mapped[float | None] = mapped_column(Float, nullable=True)


class Completion(Base):
    __tablename__ = "sprint_completion_order"
    sprint_id: Mapped[int] = mapped_column(ForeignKey("sprints.id"), primary_key=True)
    sequence: Mapped[int] = mapped_column(Integer, nullable=False, unique=True)


class LessonEvidence(Base):
    __tablename__ = "lesson_evidence"
    lesson_id: Mapped[int] = mapped_column(ForeignKey("lessons.id"), primary_key=True)
    task_id: Mapped[int] = mapped_column(ForeignKey("tasks.id"), primary_key=True)


class Mutation(Base):
    __tablename__ = "mutations"
    key: Mapped[str] = mapped_column(String(36), primary_key=True)
    route: Mapped[str] = mapped_column(Text)
    request_hash: Mapped[str] = mapped_column(String(64))
    result: Mapped[dict] = mapped_column(JSON)
