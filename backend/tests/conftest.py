"""Every API test gets its own verified SQLite copy with external networking disabled."""
import os
import socket
import tempfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import sessionmaker

ROOT = Path(__file__).resolve().parents[1]
WORK = tempfile.TemporaryDirectory(prefix=".test-", dir=ROOT)
os.environ["DATABASE_URL"] = f"sqlite:///{WORK.name}/collection.sqlite3"
for variable in ("HINDSIGHT_API_KEY", "HINDSIGHT_BANK_ID", "GROQ_API_KEY"):
    os.environ[variable] = ""

from app import db as database
from app import seed as initializer
from app.main import app


@pytest.fixture(autouse=True)
def isolated_db(monkeypatch):
    def offline(*args, **kwargs):
        raise AssertionError("External network access is disabled in backend tests.")

    monkeypatch.setattr(socket, "create_connection", offline)
    original_connect = socket.socket.connect

    def local_only(sock, address):
        if sock.family in {socket.AF_INET, socket.AF_INET6}:
            offline()
        return original_connect(sock, address)

    monkeypatch.setattr(socket.socket, "connect", local_only)
    with tempfile.TemporaryDirectory(dir=WORK.name) as directory:
        engine = database.make_engine(f"sqlite:///{directory}/test.sqlite3")
        monkeypatch.setattr(database, "engine", engine)
        monkeypatch.setattr(database, "SessionLocal", sessionmaker(engine, expire_on_commit=False, autoflush=False))
        monkeypatch.setattr(initializer, "BACKUP_DIR", Path(directory))
        initializer.seed()
        try:
            yield engine
        finally:
            engine.dispose()


@pytest.fixture
def client(isolated_db):
    with TestClient(app) as api:
        yield api


@pytest.fixture
def db(isolated_db):
    with database.SessionLocal() as session:
        yield session
