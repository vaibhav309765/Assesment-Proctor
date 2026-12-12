import { describe, expect, it } from "vitest";
import { POST as startRoute } from "@/app/api/sessions/start/route";
import { GET as sessionGetRoute } from "@/app/api/sessions/[id]/route";
import { POST as eventsRoute } from "@/app/api/sessions/events/route";
import { POST as mediaRoute } from "@/app/api/sessions/media/route";
import { POST as submitRoute } from "@/app/api/sessions/submit/route";

describe("Login Authorization & Session Token Security", () => {
  it("rejects missing, invalid, or cross-session tokens with 401", async () => {
    const startRes = await startRoute(
      new Request("http://localhost/api/sessions/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          candidateName: "Linus Torvalds",
          candidateEmail: "linus@kernel.org",
          consentAccepted: true,
        }),
      })
    );
    expect(startRes.status).toBe(201);
    const { sessionId, sessionToken } = await startRes.json();

    // Create a second session to test cross-session token isolation
    const startRes2 = await startRoute(
      new Request("http://localhost/api/sessions/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          candidateName: "Margaret Hamilton",
          candidateEmail: "margaret@apollo.org",
          consentAccepted: true,
        }),
      })
    );
    const session2 = await startRes2.json();

    // Missing token on GET /api/sessions/[id]
    const noTokenGet = await sessionGetRoute(
      new Request(`http://localhost/api/sessions/${sessionId}`),
      { params: Promise.resolve({ id: sessionId }) }
    );
    expect(noTokenGet.status).toBe(401);

    // Cross-session token on GET /api/sessions/[id]
    const wrongTokenGet = await sessionGetRoute(
      new Request(`http://localhost/api/sessions/${sessionId}`, {
        headers: { "x-session-token": session2.sessionToken },
      }),
      { params: Promise.resolve({ id: sessionId }) }
    );
    expect(wrongTokenGet.status).toBe(401);

    // Valid token on GET /api/sessions/[id]
    const validGet = await sessionGetRoute(
      new Request(`http://localhost/api/sessions/${sessionId}`, {
        headers: { Authorization: `Bearer ${sessionToken}` },
      }),
      { params: Promise.resolve({ id: sessionId }) }
    );
    expect(validGet.status).toBe(200);

    // Forged token on events, media, submit
    const forgedEvents = await eventsRoute(
      new Request("http://localhost/api/sessions/events", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-session-token": "forged-token" },
        body: JSON.stringify({ type: "integrity_blur" }),
      })
    );
    expect(forgedEvents.status).toBe(401);

    const forgedMedia = await mediaRoute(
      new Request("http://localhost/api/sessions/media", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-session-token": "forged-token" },
        body: JSON.stringify({ kind: "webcam", dataUrl: "data:image/png;base64,AA==" }),
      })
    );
    expect(forgedMedia.status).toBe(401);

    const forgedSubmit = await submitRoute(
      new Request("http://localhost/api/sessions/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-session-token": "forged-token" },
        body: JSON.stringify({ code: "test" }),
      })
    );
    expect(forgedSubmit.status).toBe(401);
  });
});
