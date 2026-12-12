import { describe, expect, it } from "vitest";
import {
  ASSESSMENT_DURATION_MS,
  GRACE_THRESHOLD_MS,
  aggregateAuditSummary,
  computeSessionStatus,
  defaultSeverityForEventType,
  evaluateStrikePolicy,
  evaluateSubmissionScore,
  evaluateSubmissionTiming,
  getRemainingSeconds,
  normalizeTelemetryEvent,
  safeParseStoredEvent,
  validateOnboardingInput,
} from "@/lib/proctoring-logic";

describe("validateOnboardingInput (UC-01)", () => {
  it("rejects empty name, invalid email, or missing consent", () => {
    expect(
      validateOnboardingInput({ candidateName: "", candidateEmail: "a@b.com", consentAccepted: true })
        .valid
    ).toBe(false);

    expect(
      validateOnboardingInput({ candidateName: "Ada", candidateEmail: "not-an-email", consentAccepted: true })
        .valid
    ).toBe(false);

    expect(
      validateOnboardingInput({ candidateName: "Ada", candidateEmail: "ada@example.com", consentAccepted: false })
        .valid
    ).toBe(false);
  });

  it("accepts valid trimmed input with consent", () => {
    const res = validateOnboardingInput({
      candidateName: "  Ada Lovelace ",
      candidateEmail: " ada@example.com ",
      consentAccepted: true,
    });
    expect(res).toEqual({
      valid: true,
      name: "Ada Lovelace",
      email: "ada@example.com",
    });
  });
});

describe("Authoritative Timing & Expiration (UC-04)", () => {
  const startMs = Date.UTC(2026, 0, 1, 12, 0, 0);
  const expiresAt = new Date(startMs + ASSESSMENT_DURATION_MS).toISOString();

  it("computes remaining seconds accurately", () => {
    expect(getRemainingSeconds(expiresAt, startMs)).toBe(900);
    expect(getRemainingSeconds(expiresAt, startMs + 60_000)).toBe(840);
    expect(getRemainingSeconds(expiresAt, startMs + ASSESSMENT_DURATION_MS + 5_000)).toBe(0);
  });

  it("allows submission within grace threshold as Submitted", () => {
    const withinGrace = startMs + ASSESSMENT_DURATION_MS + GRACE_THRESHOLD_MS - 1000;
    const timing = evaluateSubmissionTiming(expiresAt, withinGrace);
    expect(timing.isLate).toBe(false);
    expect(timing.finalStatus).toBe("Submitted");
  });

  it("flags submission exceeding grace threshold as Expired", () => {
    const pastGrace = startMs + ASSESSMENT_DURATION_MS + GRACE_THRESHOLD_MS + 5000;
    const timing = evaluateSubmissionTiming(expiresAt, pastGrace);
    expect(timing.isLate).toBe(true);
    expect(timing.lateByMs).toBe(GRACE_THRESHOLD_MS + 5000);
    expect(timing.finalStatus).toBe("Expired");
  });

  it("computes In-Progress vs Expired for unsubmitted sessions", () => {
    expect(
      computeSessionStatus({ submittedAt: null, expiresAt, isLate: false }, startMs + 1000)
    ).toBe("In-Progress");
    expect(
      computeSessionStatus(
        { submittedAt: null, expiresAt, isLate: false },
        startMs + ASSESSMENT_DURATION_MS + GRACE_THRESHOLD_MS + 1
      )
    ).toBe("Expired");
  });
});

describe("Telemetry Normalization & Corrupt Fallback (UC-03, UC-06)", () => {
  it("normalizes zero-length paste without throwing", () => {
    const ev = normalizeTelemetryEvent(
      { type: "clipboard_paste", timestamp: "2026-01-01T12:01:00.000Z", metadata: { payloadLength: 0 } },
      "sess-1",
      0,
      () => "ev-1"
    );
    expect(ev.type).toBe("clipboard_paste");
    expect(ev.corrupt).toBe(false);
    expect(ev.metadata.payloadLength).toBe(0);
  });

  it("marks unknown event types or invalid timestamps as corrupt fallback", () => {
    const ev = normalizeTelemetryEvent(
      { type: "unknown_event", timestamp: "not-a-date" },
      "sess-1",
      1,
      () => "ev-2"
    );
    expect(ev.type).toBe("corrupt");
    expect(ev.corrupt).toBe(true);
    expect(ev.metadata.rawError).toBeTruthy();
  });

  it("safely parses corrupt JSON from stored telemetry rows", () => {
    const parsed = safeParseStoredEvent({
      id: "ev-bad",
      sessionId: "sess-1",
      type: "clipboard_paste",
      timestamp: "2026-01-01T12:00:00.000Z",
      sequence: 0,
      metadataJson: "{not valid json",
    });
    expect(parsed.type).toBe("corrupt");
    expect(parsed.corrupt).toBe(true);
  });
});

describe("Flag Aggregation Heuristics & Scoring", () => {
  it("triggers flags for >3 tab switches, >100 char paste, and late submission", () => {
    const events = [
      { id: "1", sessionId: "s", type: "integrity_blur" as const, severity: "Medium" as const, timestamp: "2026-01-01T12:01:00Z", sequence: 0, metadata: {} },
      { id: "2", sessionId: "s", type: "integrity_blur" as const, severity: "Medium" as const, timestamp: "2026-01-01T12:02:00Z", sequence: 1, metadata: {} },
      { id: "3", sessionId: "s", type: "integrity_blur" as const, severity: "Medium" as const, timestamp: "2026-01-01T12:03:00Z", sequence: 2, metadata: {} },
      { id: "4", sessionId: "s", type: "integrity_blur" as const, severity: "Medium" as const, timestamp: "2026-01-01T12:04:00Z", sequence: 3, metadata: {} },
      { id: "5", sessionId: "s", type: "clipboard_paste" as const, severity: "High" as const, timestamp: "2026-01-01T12:05:00Z", sequence: 4, metadata: { payloadLength: 250 } },
      { id: "6", sessionId: "s", type: "webcam_anomaly" as const, severity: "High" as const, timestamp: "2026-01-01T12:06:00Z", sequence: 5, metadata: { anomaly: "no_face", reason: "out_of_frame" } },
      { id: "7", sessionId: "s", type: "webcam_anomaly" as const, severity: "High" as const, timestamp: "2026-01-01T12:07:00Z", sequence: 6, metadata: { anomaly: "multiple_faces", reason: "multiple_faces" } },
      { id: "8", sessionId: "s", type: "webcam_anomaly" as const, severity: "High" as const, timestamp: "2026-01-01T12:08:00Z", sequence: 7, metadata: { anomaly: "mobile_phone_detected", reason: "mobile_phone_detected" } },
    ];

    const audit = aggregateAuditSummary(events, { isLate: true, lateByMs: 30_000 });
    expect(audit.blurCount).toBe(4);
    expect(audit.largePasteCount).toBe(1);
    expect(audit.webcamAnomalyCount).toBe(3);
    expect(audit.multiPersonCount).toBe(1);
    expect(audit.mobilePhoneCount).toBe(1);
    expect(audit.maxPasteLength).toBe(250);
    expect(audit.highSeverityCount).toBe(4);
    expect(audit.flags.map((f) => f.code)).toEqual([
      "EXCESSIVE_TAB_SWITCHES",
      "LARGE_PASTE_DETECTED",
      "MULTI_PERSON_DETECTED",
      "MOBILE_PHONE_DETECTED",
      "WEBCAM_ANOMALIES",
      "LATE_SUBMISSION",
    ]);
  });

  it("classifies severity and enforces strike policy", () => {
    expect(defaultSeverityForEventType("stream_tamper")).toBe("High");
    expect(defaultSeverityForEventType("fullscreen_exit")).toBe("High");
    expect(defaultSeverityForEventType("webcam_anomaly")).toBe("High");
    expect(defaultSeverityForEventType("audio_anomaly")).toBe("Medium");
    expect(defaultSeverityForEventType("snapshot")).toBe("Low");

    expect(evaluateStrikePolicy(4, { maxHighViolations: 5 })).toEqual({
      exceeded: false,
      remainingStrikes: 1,
    });
    expect(evaluateStrikePolicy(5, { maxHighViolations: 5 })).toEqual({
      exceeded: true,
      remainingStrikes: 0,
    });
  });

  it("scores non-empty solutions deterministically", () => {
    expect(evaluateSubmissionScore("")).toBe(0);
    expect(
      evaluateSubmissionScore(
        "function createRateLimiter(maxRequests, windowMs) { const m = new Map(); return function allowRequest(u, t) { while(true){} m.push(t); return true; }; }"
      )
    ).toBe(100);
  });
});
