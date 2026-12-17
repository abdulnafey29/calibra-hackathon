"""Initialize from the verified starter image and migrate existing SQLite records."""
import hashlib
import os
import sqlite3
import tempfile
from pathlib import Path

from . import db
from . import models  # Register the legacy tables and workflow metadata.

STARTER = db.ROOT / "backups" / "starter.sqlite3"
STARTER_SHA256 = "96a96d99a225fd6b6bf27bf6c581c611c17e3ae05f50b241434370834ea5d210"


def verified_starter():
    if hashlib.sha256(STARTER.read_bytes()).hexdigest() != STARTER_SHA256:
        raise RuntimeError("The verified starter database is missing or has changed.")
    return sqlite3.connect(f"{STARTER.as_uri()}?mode=ro", uri=True)


def publish_copy(image, destination):
    """Publish atomically and never replace a concurrently created file."""
    with tempfile.NamedTemporaryFile(dir=destination.parent) as tmp:
        tmp.write(image)
        tmp.flush()
        os.fsync(tmp.fileno())
        try:
            os.link(tmp.name, destination)
        except FileExistsError:
            pass


BACKUP_DIR = db.ROOT / "backups"


def seed(engine=None):
    engine = engine or db.engine
    database = engine.url.database
    path = Path(database).resolve() if database and database != ":memory:" else None
    source = verified_starter()
    try:
        if path and not path.exists():
            publish_copy(STARTER.read_bytes(), path)
        # Also support a caller-created empty SQLite file or an in-memory database.
        raw = engine.raw_connection()
        try:
            conn = raw.driver_connection
            tables = {row[0] for row in conn.execute("select name from sqlite_master where type='table'")}
            if not tables:
                source.backup(conn)
            elif not {"sprints", "tasks", "team_members", "lessons"} <= tables:
                raise RuntimeError("Incomplete SQLite schema. Restore a verified backup before migration.")
            if conn.execute("pragma integrity_check").fetchall() != [("ok",)] or conn.execute("pragma foreign_key_check").fetchone():
                raise RuntimeError("Database integrity check failed.")
            legacy = any(r[1] == "confidence" and r[3] for r in conn.execute("pragma table_info(lessons)"))
            if legacy and path:
                # A consistent SQLite snapshot includes any committed WAL pages.
                with tempfile.TemporaryDirectory(dir=BACKUP_DIR) as temporary:
                    snapshot = Path(temporary) / "before.sqlite3"
                    with sqlite3.connect(snapshot) as saved:
                        conn.backup(saved)
                    data = snapshot.read_bytes()
                    if data != STARTER.read_bytes():
                        digest = hashlib.sha256(data).hexdigest()
                        publish_copy(data, BACKUP_DIR / f"pre-migration-{digest}.sqlite3")
        finally:
            raw.close()
        with engine.connect().execution_options(sqlite_immediate=True) as connection, connection.begin():
            legacy = any(r[1] == "confidence" and r[3] for r in connection.exec_driver_sql("pragma table_info(lessons)"))
            if legacy:
                connection.exec_driver_sql("CREATE TABLE lessons_v1 (id INTEGER PRIMARY KEY, text TEXT NOT NULL, source VARCHAR(120) NOT NULL, confidence FLOAT)")
                connection.exec_driver_sql("INSERT INTO lessons_v1 SELECT id,text,source,confidence FROM lessons")
                connection.exec_driver_sql("DROP TABLE lessons")
                connection.exec_driver_sql("ALTER TABLE lessons_v1 RENAME TO lessons")
            db.Base.metadata.create_all(connection)
            # Only the five supplied sprints have a verified pre-migration order.
            for sprint_id, name in source.execute("SELECT id,name FROM sprints ORDER BY id"):
                connection.exec_driver_sql(
                    "INSERT INTO sprint_completion_order (sprint_id,sequence) "
                    "SELECT id,id FROM sprints WHERE id=? AND name=? AND status='completed' "
                    "AND NOT EXISTS (SELECT 1 FROM sprint_completion_order WHERE sprint_id=?)",
                    (sprint_id, name, sprint_id),
                )
    finally:
        source.close()


if __name__ == "__main__":
    from .main import app  # Register every mapped table.
    seed()
    print("Verified database initialized.")
