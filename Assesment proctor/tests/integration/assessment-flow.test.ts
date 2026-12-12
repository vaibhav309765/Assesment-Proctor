import { describe, expect, it } from "vitest";
import { POST as startRoute } from "@/app/api/sessions/start/route";
import { POST as eventsRoute } from "@/app/api/sessions/events/route";
import { POST as mediaRoute } from "@/app/api/sessions/media/route";
import { POST as submitRoute } from "@/app/api/sessions/submit/route";
import { GET as reviewerListRoute } from "@/app/api/reviewer/sessions/route";
import { GET as reviewerDetailRoute } from "@/app/api/reviewer/sessions/[id]/route";
import { GET as reviewerMediaRoute } from "@/app/api/reviewer/media/[id]/route";
import { getSessionRepository } from "@/lib/repository";
import { ASSESSMENT_DURATION_MS, GRACE_THRESHOLD_MS } from "@/lib/proctoring-logic";
import { submitAssessment } from "@/lib/session-service";

describe("Integration: Candidate Start -> Telemetry -> Submit -> Reviewer Audit", () => {
  it("executes full happy-path flow and enforces UC-01..UC-06 invariants", async () => {
    // UC-01: Rejects invalid onboarding
    const badStart = await startRoute(
      new Request("http://localhost/api/sessions/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ candidateName: "", candidateEmail: "bad", consentAccepted: false }),
      })
    );
    expect(badStart.status).toBe(400);

    // UC-01: Valid onboarding initializes session
    const startRes = await startRoute(
      new Request("http://localhost/api/sessions/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          candidateName: "Grace Hopper",
          candidateEmail: "grace@compiler.org",
          consentAccepted: true,
        }),
      })
    );
    expect(startRes.status).toBe(201);
    const startData = await startRes.json();
    expect(startData.sessionId).toBeTruthy();
    expect(startData.sessionToken).toBeTruthy();
    expect(startData.durationSeconds).toBe(900);

    // UC-02 & UC-03: Record blur, focus, paste (including large paste), and snapshot
    const eventsRes = await eventsRoute(
      new Request("http://localhost/api/sessions/events", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-session-token": startData.sessionToken,
        },
        body: JSON.stringify({
          events: [
            { type: "integrity_blur", timestamp: new Date(Date.now() + 1000).toISOString() },
            { type: "integrity_focus", timestamp: new Date(Date.now() + 2000).toISOString() },
            {
              type: "clipboard_paste",
              timestamp: new Date(Date.now() + 3000).toISOString(),
              metadata: { payloadLength: 145, preview: "function createRateLimiter..." },
            },
            {
              type: "snapshot",
              timestamp: new Date(Date.now() + 4000).toISOString(),
              metadata: { snapshotIndex: 1 },
            },
          ],
        }),
      })
    );
    expect(eventsRes.status).toBe(202);
    const eventsData = await eventsRes.json();
    expect(eventsData.accepted).toBe(4);

    // Submit solution
    const code = `function createRateLimiter(maxRequests, windowMs) {
      const map = new Map();
      return function allowRequest(userId, timestampMs) {
        const list = (map.get(userId) || []).filter(t => t > timestampMs - windowMs);
        if (list.length >= maxRequests) { map.set(userId, list); return false; }
        list.push(timestampMs);
        map.set(userId, list);
        return true;
      };
    }`;

    const submitRes = await submitRoute(
      new Request("http://localhost/api/sessions/submit", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-session-token": startData.sessionToken,
        },
        body: JSON.stringify({ code, submissionType: "manual" }),
      })
    );
    expect(submitRes.status).toBe(200);
    const submitData = await submitRes.json();
    expect(submitData.status).toBe("Submitted");
    expect(submitData.score).toBe(100);

    // UC-05: Double submit returns 409 Conflict
    const doubleSubmitRes = await submitRoute(
      new Request("http://localhost/api/sessions/submit", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-session-token": startData.sessionToken,
        },
        body: JSON.stringify({ code, submissionType: "manual" }),
      })
    );
    expect(doubleSubmitRes.status).toBe(409);

    // UC-06: Reviewer Roster & Session Detail verification
    const listRes = await reviewerListRoute();
    expect(listRes.status).toBe(200);
    const listData = await listRes.json();
    expect(listData.sessions).toHaveLength(1);
    expect(listData.sessions[0].candidateName).toBe("Grace Hopper");
    expect(listData.sessions[0].status).toBe("Submitted");
    expect(listData.sessions[0].flagCount).toBe(1); // LARGE_PASTE_DETECTED

    const detailRes = await reviewerDetailRoute(
      new Request(`http://localhost/api/reviewer/sessions/${startData.sessionId}`),
      { params: Promise.resolve({ id: startData.sessionId }) }
    );
    expect(detailRes.status).toBe(200);
    const detailData = await detailRes.json();
    expect(detailData.session.submittedCode).toContain("createRateLimiter");
    expect(detailData.events).toHaveLength(4);
    expect(detailData.audit.largePasteCount).toBe(1);
    expect(detailData.audit.flags[0].code).toBe("LARGE_PASTE_DETECTED");
  });

  it("flags late submissions exceeding grace threshold as Expired", async () => {
    const startRes = await startRoute(
      new Request("http://localhost/api/sessions/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          candidateName: "Alan Turing",
          candidateEmail: "alan@bletchley.uk",
          consentAccepted: true,
        }),
      })
    );
    const startData = await startRes.json();
    const repo = getSessionRepository();
    const session = repo.getSessionById(startData.sessionId)!;
    const lateNow =
      new Date(session.expiresAt).getTime() + GRACE_THRESHOLD_MS + 10_000;

    const result = submitAssessment(
      startData.sessionToken,
      { code: "// late", submissionType: "auto" },
      lateNow
    );
    expect(result.isLate).toBe(true);
    expect(result.status).toBe("Expired");
    expect(ASSESSMENT_DURATION_MS).toBe(15 * 60 * 1000);
  });

  it("uploads and serves media snapshots and records high-severity violations", async () => {
    const tinyPng =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

    const startRes = await startRoute(
      new Request("http://localhost/api/sessions/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          candidateName: "Ada Lovelace",
          candidateEmail: "ada@analytical.org",
          consentAccepted: true,
          referencePhotoDataUrl: tinyPng,
        }),
      })
    );
    expect(startRes.status).toBe(201);
    const startData = await startRes.json();
    expect(startData.referencePhotoUrl).toMatch(/^\/api\/reviewer\/media\//);

    const mediaRes = await mediaRoute(
      new Request("http://localhost/api/sessions/media", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-session-token": startData.sessionToken,
        },
        body: JSON.stringify({
          kind: "screen",
          dataUrl: tinyPng,
        }),
      })
    );
    expect(mediaRes.status).toBe(201);
    const mediaData = await mediaRes.json();

    const fetchMediaRes = await reviewerMediaRoute(
      new Request(`http://localhost${mediaData.evidenceUrl}`),
      { params: Promise.resolve({ id: mediaData.mediaId }) }
    );
    expect(fetchMediaRes.status).toBe(200);
    expect(fetchMediaRes.headers.get("content-type")).toBe("image/png");

    // Log fullscreen exit + strike lock submission
    await eventsRoute(
      new Request("http://localhost/api/sessions/events", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-session-token": startData.sessionToken,
        },
        body: JSON.stringify({
          events: [{ type: "fullscreen_exit", severity: "High" }],
        }),
      })
    );

    const submitRes = await submitRoute(
      new Request("http://localhost/api/sessions/submit", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-session-token": startData.sessionToken,
        },
        body: JSON.stringify({ code: "// locked", submissionType: "strike_lock" }),
      })
    );
    const submitData = await submitRes.json();
    expect(submitData.terminatedByStrikePolicy).toBe(true);
  });
});
