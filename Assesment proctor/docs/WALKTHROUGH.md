# Walkthrough: Candidate & Reviewer Flow

## Architecture Overview

```mermaid
flowchart LR
  C["Candidate Browser"] -->|"POST /api/sessions/start"| API["Next.js Route Handlers"]
  C -->|"POST /api/sessions/events (blur/focus/paste/snapshot)"| API
  C -->|"POST /api/sessions/submit"| API
  R["Reviewer Dashboard (/reviewer)"] -->|"GET /api/reviewer/sessions"| API
  R -->|"GET /api/reviewer/sessions/:id"| API
  API --> S["SessionService & ProctoringLogic"]
  S --> Repo["SessionRepository Interface"]
  Repo --> SQLite["SqliteSessionRepository (data/proctor.db)"]
  Repo --> Mem["InMemorySessionRepository (Vitest)"]
```

## 1. Candidate Flow (`/`)
1. **Onboarding & Consent (UC-01)**:
   - Candidate enters Full Name, Email, and checks the **Proctoring & Telemetry Consent** box.
   - Invalid or incomplete fields block submission and focus the offending input.
2. **Coding Workspace**:
   - The top bar displays the candidate name, active proctoring badges (snapshot count & tab-switch count), authoritative `15:00` countdown, and **Submit Assessment** button.
   - Left pane presents the **Sliding Window Rate Limiter** prompt, example, and constraints.
   - Right pane provides a line-numbered code editor with `Tab` indentation and safe paste telemetry capture (UC-03).
3. **Auto-Submit & Offline Recovery (UC-04)**:
   - At `00:00`, the editor locks immediately and submits in the background.
   - If offline, the payload is cached in `localStorage` with a retry banner and automatic `online` recovery.
4. **Finalization**:
   - Displays the locked session ID, status (`Submitted` or `Expired`), timestamp, auto-score, and a direct link to inspect the session in the Reviewer Dashboard.

## 2. Reviewer Flow (`/reviewer` & `/reviewer/sessions/[id]`)
1. **Candidate Roster (`/reviewer`)**:
   - Filterable table (`All`, `In-Progress`, `Submitted`, `Expired`) showing candidate details, status badges, score, and flagged event counts.
2. **Detailed Session Audit (`/reviewer/sessions/[id]`)**:
   - **Summary Cards & Flags**: Highlights `EXCESSIVE_TAB_SWITCHES` (`>3` blurs), `LARGE_PASTE_DETECTED` (`>100` chars), `LATE_SUBMISSION`, or `CORRUPT_TELEMETRY`.
   - **Submitted Code**: Line-numbered code viewer.
   - **Chronological Integrity Timeline**: Displays every blur, focus, paste (with char count and preview), synthetic 30s snapshot thumbnail, and fallback indicators for any corrupt events (UC-06).
