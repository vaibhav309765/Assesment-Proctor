# Bug & Edge-Case Log

This log documents edge cases and defects identified during development and verification, along with root-cause analysis and implemented mitigations.

## 1. Duplicate Blur/Focus Events on Simultaneous `blur` and `visibilitychange`
- **Symptom**: Switching browser tabs in Chromium fires both `window.blur` and `document.visibilitychange` (`hidden = true`) within the same millisecond, producing duplicate `integrity_blur` events and identical timestamps.
- **Root Cause**: Listening to both window-level and document-level focus APIs without state deduplication causes redundant telemetry emissions and inflated tab-switch counts.
- **Mitigation**: Introduced `isFocusedRef` state guard and `nextMonotonicIsoTimestamp()` in `src/hooks/useProctoringTelemetry.ts`. Consecutive blur or focus transitions while already in that state are ignored, and timestamps are guaranteed strictly increasing (`max(now, last + 1)`).

## 2. Mid-Test Page Refresh Resetting Client Countdown
- **Symptom**: Refreshing the browser during an active assessment would either kick the candidate back to onboarding or reset the 15-minute timer if state lived only in React memory.
- **Root Cause**: Ephemeral component state does not survive a page reload, and trusting client-stored remaining seconds would allow timer manipulation.
- **Mitigation**: Added `GET /api/sessions/[id]` authenticated by `x-session-token`. On mount, `CandidateAssessment.tsx` restores `{ sessionId, sessionToken }` from `sessionStorage`, fetches authoritative `expiresAt` from the server, and recovers the candidate's in-progress code from `localStorage`.

## 3. Corrupt or Malformed Telemetry Breaking Reviewer Audit Rendering
- **Symptom**: If a telemetry row in SQLite contains truncated JSON in `metadata_json` or an unrecognized event `type` (e.g., from a partial client crash or schema drift), `JSON.parse` or UI switch statements could throw and crash `/reviewer/sessions/[id]`.
- **Root Cause**: Unvalidated `JSON.parse` on persisted telemetry metadata and assuming all database rows conform to current TypeScript union types.
- **Mitigation**: Implemented `safeParseStoredEvent()` in `src/lib/proctoring-logic.ts` and `normalizeTelemetryEvent()` on ingestion. Any unparseable metadata or unknown event type is converted into a `corrupt` fallback `TelemetryEvent`, counted in `AuditSummary.corruptEventCount`, and rendered with an explicit fallback indicator in the Reviewer Timeline (UC-06).

## 4. Network Drop During Auto-Submission at `00:00`
- **Symptom**: If a candidate loses internet connectivity right as the 15-minute timer expires, the background auto-submit `fetch` rejects and the candidate's code could be lost.
- **Root Cause**: Single-shot `fetch` without local persistence or connectivity recovery.
- **Mitigation**: In `CandidateAssessment.tsx`, failed submission requests serialize `{ sessionId, sessionToken, code, submissionType }` into `localStorage` (`proctor_pending_submission`), display a prominent retry alert with a manual **Retry Submission** button, and attach a `window.online` listener to automatically retry once connectivity returns.
