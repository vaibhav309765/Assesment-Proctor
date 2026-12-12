# Proctor — Minimalist Proctored Technical Assessment App

A full-stack, minimalist web application for delivering timed proctored coding assessments with custom question set uploads, multi-language code evaluation, live proctoring telemetry, and a reviewer audit dashboard.

## Features

- **Pre-Exam Onboarding & System Check (UC-01)**: Validates candidate name, email, proctoring consent, single-monitor check, webcam reference photo ID, microphone check, entire-screen share, and fullscreen enforcement before starting the server clock.
- **Custom Question Set Upload (`/questions`)**:
  - Upload a `.json` file (drag-and-drop or file picker), paste JSON directly, download/load a sample template, or reset back to the default **Sliding Window Rate Limiter** question.
  - Persists uploaded sets to `data/questions.json` (configurable via `QUESTIONS_FILE_PATH`).
  - Supports multiple questions with custom `timeLimitMinutes`, per-language `starterCode`, `entryFunction`, and automated `testCases`.
- **Fixed-Viewport Coding Workspace**:
  - Locked to viewport height (`calc(100dvh - 56px)`) with no outer page scrolling; the question prompt, line-numbered code editor, and test case results scroll internally.
  - Supports JavaScript, TypeScript, Python, Java, and C++ with per-language drafts and `Tab` indentation.
- **Live Camera Proctor Widget**:
  - Real-time camera feed with face/device detection overlay and check pills (`Face`, `Facing`, `No Phone`).
  - **Draggable** by its header handle (clamped within the viewport) and **minimizable** into a compact status bar without interrupting live video playback or face tracking.
- **Integrity Telemetry (UC-02, UC-03)**:
  - Paired, monotonic `integrity_blur` and `integrity_focus` tab-switch events.
  - `clipboard_paste` payload length and preview capture (safe on restricted/empty clipboard access).
  - Fullscreen exit, stream tamper, audio/webcam anomaly, and high-severity strike lockout tracking.
- **Code Execution & Test Case Evaluation**:
  - Live **Run Tests** execution via `POST /api/sessions/run` for JavaScript/TypeScript (Node `vm` sandbox with timeouts) and Python subprocesses, with structural heuristic fallback for Java/C++ or questions without executable test cases.
- **Authoritative Timing & Idempotent Submission (UC-04, UC-05)**:
  - Server-side deadline checks with a 15-second grace threshold (`GRACE_THRESHOLD_MS`).
  - Automatic lock and submission on expiry or strike limit, with `localStorage` fallback caching and retry if offline.
  - Double-submit prevention returning `409 Conflict` on duplicate submissions.
- **Reviewer Dashboard & Audit View (UC-06)**:
  - Candidate Roster (`/reviewer`) with status filters (`In-Progress`, `Submitted`, `Expired`), scores, and flagged event counts.
  - Detailed Session Audit (`/reviewer/sessions/[id]`) displaying submitted code, chronological telemetry timeline, captured media evidence, integrity flags, and corrupt-event fallback rendering.

## Framework & Architecture Rationale

- **Next.js (App Router) + TypeScript**: Unifies the candidate UI, question uploader, reviewer dashboard, and REST API route handlers in one type-safe full-stack project.
- **Decoupled Persistence (`node:sqlite` + Repository Pattern)**:
  - Session and telemetry logic depends on the `SessionRepository` interface (`src/lib/repository/session-repository.ts`). Production uses `SqliteSessionRepository` backed by Node's built-in `node:sqlite` (`data/proctor.db` in WAL mode, zero native compilation dependencies), while tests swap in `InMemorySessionRepository`.
  - Uploaded question sets are stored in `data/questions.json` via `src/lib/question-store.ts`, with a `QUESTIONS_FILE_PATH` environment override so tests stay fully isolated from local data.
- **Pure CSS Design Tokens**: Lightweight CSS custom properties in `src/app/globals.css` with dark/light theme support, accessible validation, and smooth transitions—no heavy UI component library overhead.
- **Vitest + React Testing Library**: Fast TypeScript unit, API integration, and UI component testing with `jsdom`.

## Local Setup

### Prerequisites
- **Node.js >= 22.5** (required for built-in `node:sqlite`; tested on Node v24)
- *(Optional)* **Python 3** on `PATH` for executing Python test cases during `Run Tests` and submission grading

### Installation & Running Locally

```bash
# 1. Install dependencies
npm install

# 2. Start the development server
npm run dev
```

Or build and run in production mode:

```bash
npm run build
npm start
```

Open:
- **Candidate Exam:** http://localhost:3000
- **Upload Questions:** http://localhost:3000/questions
- **Reviewer Dashboard:** http://localhost:3000/reviewer

## Test & Verification Commands

```bash
# Run all unit, integration, and UI tests once
npm test

# Run tests in watch mode during development
npm run test:watch

# Run a single integration test file
npx vitest run tests/integration/question-upload.test.ts

# Type-check without emitting files
npx tsc --noEmit

# Production build (compiles all pages and API routes)
npm run build

# Lint the project
npm run lint
```

### Current Test Coverage
- **Unit tests (`tests/unit/`)**: `proctoring-logic`, `face-tracker`, `code-evaluator`, `sqlite-repository`
- **Integration tests (`tests/integration/`)**: `assessment-flow`, `question-upload`, `auth-and-security`, `submission-failure`
- **UI tests (`tests/ui/`)**: `fullscreen`, `proctor-ui`, `submission-fail`

## API Endpoints

| Method | Path | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/questions` | Returns the active question set (`uploaded` or `default`) |
| `POST` | `/api/questions` | Validates and saves a custom JSON question set |
| `DELETE` | `/api/questions` | Resets back to the default Rate Limiter question |
| `POST` | `/api/sessions/start` | Validates onboarding & consent, creates session token, starts server clock |
| `GET` | `/api/sessions/[id]` | Restores active session state, question, & remaining time on refresh |
| `POST` | `/api/sessions/run` | Executes candidate code against the active question's test cases |
| `POST` | `/api/sessions/events` | Records batched or single proctoring telemetry events |
| `POST` | `/api/sessions/media` | Uploads webcam, screen, or reference photo snapshots |
| `POST` | `/api/sessions/submit` | Finalizes submission, grades code, enforces deadline & idempotency (`409`) |
| `GET` | `/api/reviewer/sessions` | Lists all candidate sessions with status, score, and flag counts |
| `GET` | `/api/reviewer/sessions/[id]` | Returns full audit payload, code, timeline events, media, and flags |
| `GET` | `/api/reviewer/media/[id]` | Serves stored evidence media snapshots |

## Question Set JSON Format

`POST /api/questions` (and the `/questions` uploader) accepts an array of questions, `{ "questions": [...] }`, or a single question object:

```json
{
  "questions": [
    {
      "id": "q-two-sum-01",
      "title": "Two Sum",
      "difficulty": "Easy",
      "timeLimitMinutes": 15,
      "prompt": "Return indices of two numbers that add up to target.",
      "examples": [
        {
          "input": "nums = [2, 7, 11, 15], target = 9",
          "output": "[0, 1]",
          "explanation": "nums[0] + nums[1] == 9"
        }
      ],
      "constraints": ["2 <= nums.length <= 10^4"],
      "entryFunction": { "js": "twoSum", "python": "two_sum" },
      "starterCode": {
        "javascript": "function twoSum(nums, target) {\n  return [];\n}\n",
        "python": "def two_sum(nums, target):\n    return []\n"
      },
      "testCases": [
        { "id": "tc-1", "name": "Basic pair", "args": [[2, 7, 11, 15], 9], "expected": [0, 1] }
      ]
    }
  ]
}
```

## QA Documentation

- [Manual & Exploratory Test Matrix](docs/TEST_MATRIX.md)
- [Bug & Edge-Case Log](docs/BUG_LOG.md)
- [Architecture & Flow Walkthrough](docs/WALKTHROUGH.md)
