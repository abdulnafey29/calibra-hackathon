import os
from pathlib import Path

from dotenv import load_dotenv
from sqlalchemy import create_engine, event
from sqlalchemy.orm import DeclarativeBase, sessionmaker
from sqlalchemy.pool import StaticPool

ROOT = Path(__file__).resolve().parents[1]
load_dotenv(ROOT / ".env")
DATABASE_URL = os.getenv("DATABASE_URL", f"sqlite:///{ROOT / 'calibra.db'}")


class Base(DeclarativeBase):
    pass


def make_engine(url):
    if not url.startswith("sqlite:"):
        raise ValueError("Calibra requires a SQLite DATABASE_URL.")
    kwargs = {"poolclass": StaticPool} if url in {"sqlite://", "sqlite:///:memory:"} else {}
    engine = create_engine(url, connect_args={"check_same_thread": False, "timeout": 10}, **kwargs)

    @event.listens_for(engine, "connect")
    def configure(conn, _):
        conn.isolation_level = None
        conn.execute("PRAGMA foreign_keys=ON")

    @event.listens_for(engine, "begin")
    def begin(conn):
        immediate = conn.get_execution_options().get("sqlite_immediate", False)
        conn.exec_driver_sql("BEGIN IMMEDIATE" if immediate else "BEGIN")

    return engine


engine = make_engine(DATABASE_URL)
SessionLocal = sessionmaker(engine, autoflush=False, expire_on_commit=False)


def get_db():
    with SessionLocal() as session:
        yield session
