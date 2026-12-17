# Calibra test cases and judge walkthrough

## Automated tests included

| ID | Scenario | Expected result |
|---|---|---|
| UT-01 | Repeated 2x frontend underestimation | Bias engine returns 2.0x with 3 samples |
| UT-02 | Memory OFF | Adjusted estimate equals raw estimate |
| UT-03 | Memory ON | Matching owner/type estimate is calibrated |
| UT-04 | No matching history | Estimate remains unchanged |
| UT-05 | Empty plan | No division-by-zero; overage is zero |
| API-01 | GET /api/health | `status=ok` |
| API-02 | GET /api/dashboard | At least 50 tasks and exactly 5 team members |
| API-03 | POST /api/plan memory OFF then ON | Both requests succeed; ON reflects supported history |
| API-04 | Close unknown task | HTTP 404 |

Run with `cd backend && pytest -q`.

## Manual end-to-end acceptance

1. Start API and React app.
2. Confirm the dashboard loads from `/api/dashboard`.
3. Open Sprint planner.
4. Keep the task list identical and run with Hindsight memory OFF.
5. Turn memory ON and rerun. Confirm matching task types have calibrated estimates and evidence.
6. Confirm capacity warnings appear when a person's planned work exceeds configured capacity.
7. Close a task with actual duration and a slip reason.
8. Confirm the task is persisted and memory retain is attempted.
9. Run retrospective and inspect newly generated lessons.
10. Reload the dashboard and verify task history persists.

## 60–90 second judge demo

- 0–10s: “Meet a five-person engineering team. Their estimates have repeatedly missed reality.”
- 10–25s: Show the five sprints and 50 completed synthetic tasks. Explain task, person and team memory.
- 25–40s: Plan the same tasks with memory OFF. Show raw estimates.
- 40–55s: Switch memory ON. Show owner/task-type calibration factors, reasons and capacity warnings.
- 55–70s: Close a task with actual effort and a slip reason; show the retained memory event.
- 70–85s: Run retrospective and show a new lesson. Close with: “Every team learns from its mistakes in retros — then forgets. Calibra never forgets.”

## Known limitations to disclose

- The backend's deterministic calibration and SQLite persistence work locally.
- Hindsight Cloud and Groq require credentials and network access; cloud connectivity was not verified in this build environment.
- The frontend dependency installation/build could not be verified here because `npm install` timed out. Run `npm install && npm run build` locally before the live demo.
- The supplied chart uses the seeded synthetic task history. Label it synthetic in the judge presentation.
