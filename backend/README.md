# Calibra backend

FastAPI, SQLAlchemy and SQLite, implementing `API_CONTRACT.md` v1 (17 routes).
**Python calculates. Hindsight remembers. Groq explains. The user decides.**

## Setup

```bash
cd backend
python3.11 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env          # optional; runs fully local without keys
python -m uvicorn app.main:app --reload --port 8000
```

Run the server from `backend/` so the database path resolves. Endpoints:

- `http://127.0.0.1:8000/api/health`
- `/docs`
- `/openapi.json`

Run the tests from `backend/`:

```bash
python -m pytest -q
```

Each test gets its own temporary SQLite copy, and external network access is blocked during tests.

## Environment

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | SQLite URL. Defaults to `backend/calibra.db`. Only SQLite is supported. |
| `ALLOWED_FRONTEND_ORIGINS` | Comma-separated CORS origins. Defaults to the two Vite origins on port 5173. |
| `HINDSIGHT_API_KEY`, `HINDSIGHT_BASE_URL`, `HINDSIGHT_BANK_ID` | All three are required. The URL must be HTTPS. With any of them missing, Hindsight is `unconfigured`. |
| `GROQ_API_KEY`, `GROQ_MODEL` | Optional. Without a key, a deterministic local explanation is used. |

Secrets live only in `backend/.env`, which git ignores. They are never logged or returned by the API.

## Data preservation and migration

- `backups/starter.sqlite3` is a byte-exact image of the supplied database. Startup checks its SHA-256 and refuses to run if it has changed.
- On first start, a missing database is created from that image. An existing database is integrity-checked. Before the one-time legacy migration (which makes `lessons.confidence` nullable), the database is backed up to `backups/pre-migration-<sha256>.sqlite3`.
- Seeding is idempotent. It adds only workflow tables: completion order, lesson evidence, idempotency ledger, retention ledger and plan-context cache. No team members, sprints, tasks or lessons are invented.
- A test confirms that the starter image matches `sample_data/synthetic_tasks.csv` (5 people, 5 sprints, 50 tasks).

## How it works

| Area | Module | Notes |
|---|---|---|
| Estimator | `estimation.py` | Groups by (owner, category), case-insensitively. Needs at least 2 completed positive records. Takes the median of actual ÷ estimate, clamps it to [0.75, 2.5], then shrinks it toward 1 with weight min(n/3, 1). The unrounded factor is applied and the result rounded to 1 decimal. Totals use exact decimal sums. |
| Planning | `intelligence.py` | `/plan`, `/plan/compare` (one snapshot ID for both modes, with evidence frozen per snapshot), `/replay` (strictly earlier completed sprints, with no access to target actuals before prediction), `/rescue` (read-only, deterministic, checks for dependency cycles). |
| Memory | `memory.py`, `providers.py` | SQLite is authoritative. Hindsight Recall and Reflect only *select* source documents, and these are accepted only when their document ID and content version match a retention receipt. Python renders the text from SQLite. Memory OFF makes no provider calls. Sync is explicit, idempotent (stable document IDs and a version ledger), and works in batches of 50. |
| Groq | `agent.py` | Groq receives approved, pre-rendered clauses and may return only `{"ids": [...]}` referencing one to three of them. Any other output falls back to local text. Numbers are always rendered by Python. |
| Lifecycle | `writes.py` | Idempotency keys are stored atomically with the route, a request hash and the result. A reused key with different content returns 409. The local commit happens before cloud retention, and a retention failure returns a warning without a second write. Historical sprints are locked. |

## Known limitations

- **Hindsight and Groq were not verified live.** No credentials were available, and mocked tests cannot prove connectivity. Status stays `unverified` until a real provider call succeeds.
- The code never creates a Hindsight bank. It expects `HINDSIGHT_BANK_ID` to name an existing bank.
- Each supplied owner works in exactly one category, so person and category effects cannot be separated. Every planning response says so.
- The three legacy lessons have no verifiable task IDs. They are shown with empty `task_ids` and kept out of planning evidence.
- Retrospective lessons are deduplicated per sprint source, so the same observation from two different sprints is stored twice, with separate provenance.
- The supplied history is synthetic demonstration data, and replay results are a synthetic evaluation.
