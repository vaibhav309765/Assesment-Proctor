// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CandidateAssessment } from "@/components/CandidateAssessment";
import { DEFAULT_ASSESSMENT_QUESTION } from "@/lib/assessment-prompt";

describe("Exam Submission Failure & Offline Retry Recovery (UC-04)", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    Object.defineProperty(document, "fullscreenElement", {
      configurable: true,
      value: document.documentElement,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("caches submission locally on network failure and recovers on Retry Submission", async () => {
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

    sessionStorage.setItem(
      "proctor_active_session",
      JSON.stringify({ sessionId: "sess-net", sessionToken: "tok-net" })
    );

    const fetchMock = vi.fn(async (url: string) => {
      if (url.startsWith("/api/sessions/sess-net")) {
        return new Response(
          JSON.stringify({
            sessionId: "sess-net",
            candidateName: "Ada Lovelace",
            candidateEmail: "ada@example.com",
            startedAt: new Date().toISOString(),
            expiresAt,
            submittedAt: null,
            status: "In-Progress",
            remainingSeconds: 600,
            question: DEFAULT_ASSESSMENT_QUESTION,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url === "/api/sessions/submit") {
        // First submit call drops due to network error
        return Promise.reject(new TypeError("Failed to fetch"));
      }
      return new Response(JSON.stringify({ accepted: 1 }), { status: 202 });
    });

    vi.stubGlobal("fetch", fetchMock);

    render(<CandidateAssessment />);

    // Wait for workspace to restore
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /submit assessment/i })).toBeTruthy();
    });

    // Click Submit Assessment -> network fails!
    fireEvent.click(screen.getByRole("button", { name: /submit assessment/i }));

    await waitFor(() => {
      expect(screen.getByText(/cached locally/i)).toBeTruthy();
      expect(screen.getByRole("button", { name: /retry submission/i })).toBeTruthy();
    });

    // Verify fallback cache exists in localStorage
    const cachedRaw = localStorage.getItem("proctor_pending_submission");
    expect(cachedRaw).toBeTruthy();
    expect(JSON.parse(cachedRaw!).sessionId).toBe("sess-net");

    // Restore network and click Retry Submission
    fetchMock.mockImplementationOnce(async () =>
      new Response(
        JSON.stringify({
          sessionId: "sess-net",
          status: "Submitted",
          submittedAt: new Date().toISOString(),
          isLate: false,
          score: 100,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    fireEvent.click(screen.getByRole("button", { name: /retry submission/i }));

    await waitFor(() => {
      expect(screen.getByText(/assessment finalized/i)).toBeTruthy();
    });

    // Pending cache cleared after successful retry
    expect(localStorage.getItem("proctor_pending_submission")).toBeNull();
  });
});
