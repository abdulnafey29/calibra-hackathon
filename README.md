# CALIBRA — Hindsight-powered estimation agent

A hackathon MVP for learning from completed sprint work and calibrating future estimates.

## Stack
- Backend: FastAPI + SQLite (easy local demo; switch to PostgreSQL with `DATABASE_URL`)
- Frontend: React + Vite
- Deterministic estimation: plain Python
- Optional long-term memory: Hindsight Python SDK
- Optional natural-language explanation: Groq API

## Quick start

### Backend
```bash
cd backend
python -m venv .venv
# Windows: .venv\Scripts\activate
# macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
python -m app.seed
uvicorn app.main:app --reload
```
API: http://127.0.0.1:8000
Swagger: http://127.0.0.1:8000/docs

### Frontend
```bash
cd frontend
npm install
npm run dev
```
Open the Vite URL shown in the terminal.

### Tests
```bash
cd backend
pytest -q
```

## Environment
Copy `backend/.env.example` to `backend/.env`.
- `DATABASE_URL=sqlite:///./calibra.db`
- `HINDSIGHT_API_KEY=` optional
- `HINDSIGHT_BASE_URL=https://api.hindsight.ai`
- `HINDSIGHT_BANK_ID=calibra-demo`
- `GROQ_API_KEY=` optional
- `GROQ_MODEL=openai/gpt-oss-120b`

The app works without external keys using deterministic local memory and explanations.
Never commit `.env`.

## Demo path
1. Open dashboard and show completed sprint history.
2. Open Sprint Planner and compare Memory OFF vs ON.
3. Explain the adjustment evidence and capacity warning.
4. Close a task with actual duration and slip reason.
5. Open Hindsight to show retained task, person pattern and team lesson.
6. Trigger retrospective and show the newly learned lesson.

## Important honesty note
External Hindsight and Groq connectivity cannot be verified without your own credentials and network access. The local fallback is fully usable for a demo; do not claim a cloud operation succeeded unless the API confirms it.
