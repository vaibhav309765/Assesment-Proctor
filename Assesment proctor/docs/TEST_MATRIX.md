# Manual & Exploratory Test Matrix

| Test ID | Category | Scenario | Steps | Expected Result |
| :--- | :--- | :--- | :--- | :--- |
| **TM-01** | Functional (UC-01) | Empty / Invalid Onboarding | Leave Name blank or enter `invalid-email` or leave consent unchecked, then click **Start 15-Minute Assessment**. | Submission is halted; error banner appears; focus moves to invalid field; no `POST /api/sessions/start` request is sent. |
| **TM-02** | Functional (UC-01) | Valid Session Start | Enter valid Name, Email, check consent, and submit. | Workspace unlocks; `15:00` countdown begins; `sessionStorage` stores token; `POST /api/sessions/start` returns `201`. |
| **TM-03** | Functional (UC-02) | Tab Focus Lost & Regained | Switch to another browser tab for 3 seconds, then return. | `integrity_blur` and `integrity_focus` events are queued and flushed with paired, non-overlapping timestamps. |
| **TM-04** | Edge (UC-02) | Rapid Window Switching | Alt-Tab / click outside and back rapidly 5 times within 1 second. | Duplicate consecutive blurs/focuses are deduplicated by `isFocusedRef`; monotonic timestamps prevent collisions. |
| **TM-05** | Functional (UC-03) | External Code Paste | Copy 150 characters of code and paste into editor. | `clipboard_paste` logged with `payloadLength: 150` and preview; Reviewer Audit flags `LARGE_PASTE_DETECTED`. |
| **TM-06** | Edge (UC-03) | Zero-Length / Blocked Clipboard | Trigger paste with empty clipboard or mocked `clipboardData = null`. | Editor does not throw; `payloadLength: 0` is safely recorded or ignored. |
| **TM-07** | Edge (Mid-Test Refresh) | Page Reload During Assessment | Refresh browser (`F5`) at `12:30` remaining. | `GET /api/sessions/[id]` restores session and code draft from `localStorage`; timer resumes from server `expiresAt` without resetting to `15:00`. |
| **TM-08** | Functional (UC-04) | Hard Expiration Auto-Submit | Allow timer to reach `00:00`. | Editor disables immediately; `POST /api/sessions/submit` fires with `submissionType: "auto"`. |
| **TM-09** | Edge (UC-04) | Network Offline During Submit | Disable network in DevTools, then click Submit (or hit `00:00`). | Payload is cached in `localStorage` (`proctor_pending_submission`); retry alert appears; re-enabling network auto-retries or manual Retry succeeds. |
| **TM-10** | Security (UC-05) | Double Submit Prevention | Double-click Submit button or replay `POST /api/sessions/submit` via `curl`. | First call returns `200 OK`; second call returns `409 Conflict` without overwriting `submittedAt` or `submittedCode`. |
| **TM-11** | Security | Client Clock Tampering | Advance system clock backwards by 10 minutes and submit after real 15m+15s elapsed. | Server uses authoritative `Date.now()` vs `expiresAt`; session is marked `Expired` with `LATE_SUBMISSION` flag. |
| **TM-12** | Security | Missing / Forged Session Token | Call `POST /api/sessions/events` without `x-session-token` or with random UUID. | Server returns `401 Unauthorized`. |
| **TM-13** | Functional (UC-06) | Reviewer Roster & Audit | Navigate to `/reviewer` and click **Inspect** on a session. | Roster shows Status, Score, and Flagged count; Detail page shows code with line numbers, timeline, and flags. |
| **TM-14** | Edge (UC-06) | Corrupt Telemetry Record | Insert a row with invalid JSON metadata or unknown `type` into `telemetry_events`. | `safeParseStoredEvent` catches error; Reviewer Audit renders `[Corrupt Event]` fallback indicator instead of crashing. |
