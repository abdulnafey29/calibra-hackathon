# Calibra frontend

React + Vite client for Calibra. It follows `API_CONTRACT.md` v1. All numbers come from the FastAPI backend, and the interface does no business arithmetic.

## Setup

```bash
cd frontend
npm install
cp .env.example .env    # optional; the default is http://127.0.0.1:8000
npm run dev             # http://127.0.0.1:5173 (strict port)
npm run build           # production build in dist/
npm run preview         # serves dist/ on 127.0.0.1:4173
```

The backend must allow CORS from `http://localhost:5173` and `http://127.0.0.1:5173`. If you use `npm run preview` on port 4173, the backend must allow that origin too.

## Structure

| Path | Purpose |
|---|---|
| `src/api.js` | The only place that calls `fetch`. It handles timeouts, cancellation, `Idempotency-Key` headers, and error types (offline, timeout, unavailable, validation, http, parse). |
| `src/hooks.js` | `useResource` (GET with stale-response protection and retry), `useMutation` (writes that keep a key for retries of identical content), and scroll/reveal/reduced-motion hooks. |
| `src/store.jsx` | Shared dashboard, memory and integration resources, plus the local **draft** with its comparison, rescue constraints and undo stack. |
| `src/Landing.jsx` | Scroll-driven landing page in seven sections: hero, problem, lessons, memory, reveal, proof and CTA. Every data visual uses live API responses. |
| `src/Shell.jsx` | Workspace sidebar and topbar, with an off-canvas menu on narrow screens. |
| `src/pages/*` | Overview, Planner (comparison, evidence drawer, single plan, sprint workflow), Replay, Team, Memory, Rescue, Retro and Status. |

Routing uses the URL hash: `#/` for the landing page and `#/app/<page>` for the workspace.

## Data rules the UI follows

- No mock data, sample records or invented metrics are shipped. Empty or unavailable states are shown as such.
- The starter's four draft tasks are kept as **editable, unsaved** inputs. They are written to the database only when a user adds a task to an active sprint.
- Editing the draft clears the comparison. Responses that arrive after the draft has changed are discarded.
- A FastAPI 404 `Not Found` or 405 is shown as "Awaiting backend endpoint", never as an empty success.
- Memory mode is always labelled. Local SQLite results are never presented as Hindsight Cloud results.
- Bar widths use backend values scaled for display only. They are the only arithmetic in the UI.

## Known limitations

- No photography is included. Suitably licensed images were not available in this environment, so the hero uses typography and a live record "ledger".
- Fonts load from Google Fonts. When offline, system serif, sans and mono fonts are used instead.
- Browser checks were run by hand in an embedded Chromium browser. There is no automated Playwright suite yet.
- The constraints table in Sprint Rescue scrolls sideways on phones instead of stacking.
