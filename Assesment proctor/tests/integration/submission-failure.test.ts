import { describe, expect, it, vi } from "vitest";
import { POST as startRoute } from "@/app/api/sessions/start/route";
import { POST as submitRoute } from "@/app/api/sessions/submit/route";
import { getSessionRepository } from "@/lib/repository";
import { GRACE_THRESHOLD_MS } from "@/lib/proctoring-logic";
import { submitAssessment } from "@/lib/session-service";

describe("Exam Submission Failure & Edge Cases", () => {
  it("returns 401 when submitting without a valid session token", async () => {
    const res = await submitRoute(
      new Request("http://localhost/api/sessions/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: "// attempt" }),
      })
    );
    expect(res.status).toBe(401);
  });

  it("returns 500 if repository finalization unexpectedly fails", async () => {
    const startRes = await startRoute(
      new Request("http://localhost/api/sessions/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          candidateName: "Ken Thompson",
          candidateEmail: "ken@unix.org",
          consentAccepted: true,
        }),
      })
    );
    const { sessionToken } = await startRes.json();

    const repo = getSessionRepository();
    vi.spyOn(repo, "finalizeSession").mockReturnValueOnce(null);

    const res = await submitRoute(
      new Request("http://localhost/api/sessions/submit", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-session-token": sessionToken,
        },
        body: JSON.stringify({ code: "// code", submissionType: "manual" }),
      })
    );
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error).toMatch(/failed to finalize/i);
  });

  it("rejects duplicate submission with 409 and preserves original score and timestamp", async () => {
    const startRes = await startRoute(
      new Request("http://localhost/api/sessions/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          candidateName: "Dennis Ritchie",
          candidateEmail: "dennis@bell.org",
          consentAccepted: true,
        }),
      })
    );
    const { sessionToken } = await startRes.json();

    const first = await submitRoute(
      new Request("http://localhost/api/sessions/submit", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-session-token": sessionToken,
        },
        body: JSON.stringify({ code: "function createRateLimiter(){}", submissionType: "manual" }),
      })
    );
    expect(first.status).toBe(200);
    const firstBody = await first.json();

    const second = await submitRoute(
      new Request("http://localhost/api/sessions/submit", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-session-token": sessionToken,
        },
        body: JSON.stringify({ code: "// tampered second submit", submissionType: "manual" }),
      })
    );
    expect(second.status).toBe(409);
    const secondBody = await second.json();
    expect(secondBody.submittedAt).toBe(firstBody.submittedAt);
    expect(secondBody.score).toBe(firstBody.score);
  });

  it("flags late auto-submit exceeding grace threshold as Expired", async () => {
    const startRes = await startRoute(
      new Request("http://localhost/api/sessions/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          candidateName: "Barbara Liskov",
          candidateEmail: "barbara@mit.edu",
          consentAccepted: true,
        }),
      })
    );
    const { sessionId, sessionToken } = await startRes.json();
    const session = getSessionRepository().getSessionById(sessionId)!;

    const lateTime = new Date(session.expiresAt).getTime() + GRACE_THRESHOLD_MS + 5_000;
    const res = submitAssessment(
      sessionToken,
      { code: "// late", submissionType: "auto" },
      lateTime
    );
    expect(res.isLate).toBe(true);
    expect(res.status).toBe("Expired");
  });
});
