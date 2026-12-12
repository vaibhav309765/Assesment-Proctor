import {
  AssessmentSession,
  AuditSummary,
  EscalationPolicy,
  EventSeverity,
  IntegrityFlag,
  SessionStatus,
  TelemetryEvent,
  TelemetryEventInput,
  TelemetryEventType,
} from "./types";

export const ASSESSMENT_DURATION_MS = 15 * 60 * 1000; // 15 minutes
export const GRACE_THRESHOLD_MS = 15 * 1000; // 15 seconds network grace
export const TAB_SWITCH_FLAG_THRESHOLD = 3;
export const LARGE_PASTE_CHAR_THRESHOLD = 100;

export const DEFAULT_ESCALATION_POLICY: EscalationPolicy = {
  maxHighViolations: 5,
};

export function isValidEmail(email: string): boolean {
  const trimmed = email.trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}

export function validateOnboardingInput(input: {
  candidateName?: unknown;
  candidateEmail?: unknown;
  consentAccepted?: unknown;
}): { valid: true; name: string; email: string } | { valid: false; error: string } {
  const name = typeof input.candidateName === "string" ? input.candidateName.trim() : "";
  const email = typeof input.candidateEmail === "string" ? input.candidateEmail.trim() : "";
  const consent = input.consentAccepted === true;

  if (!name || name.length < 2) {
    return { valid: false, error: "Full name is required (at least 2 characters)." };
  }
  if (!email || !isValidEmail(email)) {
    return { valid: false, error: "A valid email address is required." };
  }
  if (!consent) {
    return {
      valid: false,
      error: "You must acknowledge camera, microphone, screen, and browser monitoring consent.",
    };
  }

  return { valid: true, name, email };
}

export function computeSessionStatus(
  session: Pick<AssessmentSession, "submittedAt" | "expiresAt" | "isLate">,
  nowMs: number = Date.now()
): SessionStatus {
  if (session.submittedAt) {
    return session.isLate ? "Expired" : "Submitted";
  }
  const expiresMs = new Date(session.expiresAt).getTime();
  if (Number.isNaN(expiresMs) || nowMs > expiresMs + GRACE_THRESHOLD_MS) {
    return "Expired";
  }
  return "In-Progress";
}

export function evaluateSubmissionTiming(
  expiresAtIso: string,
  nowMs: number = Date.now()
): { isLate: boolean; lateByMs: number; finalStatus: SessionStatus } {
  const expiresMs = new Date(expiresAtIso).getTime();
  if (Number.isNaN(expiresMs)) {
    return { isLate: true, lateByMs: 0, finalStatus: "Expired" };
  }
  const diff = nowMs - expiresMs;
  const isLate = diff > GRACE_THRESHOLD_MS;
  return {
    isLate,
    lateByMs: Math.max(0, diff),
    finalStatus: isLate ? "Expired" : "Submitted",
  };
}

export function getRemainingSeconds(expiresAtIso: string, nowMs: number = Date.now()): number {
  const expiresMs = new Date(expiresAtIso).getTime();
  if (Number.isNaN(expiresMs)) return 0;
  return Math.max(0, Math.ceil((expiresMs - nowMs) / 1000));
}

const VALID_EVENT_TYPES: Record<string, TelemetryEventType> = {
  blur: "integrity_blur",
  integrity_blur: "integrity_blur",
  focus: "integrity_focus",
  integrity_focus: "integrity_focus",
  paste: "clipboard_paste",
  clipboard_paste: "clipboard_paste",
  clipboard_blocked: "clipboard_blocked",
  devtools_shortcut: "devtools_shortcut",
  fullscreen_exit: "fullscreen_exit",
  fullscreen_enter: "fullscreen_enter",
  stream_tamper: "stream_tamper",
  audio_anomaly: "audio_anomaly",
  webcam_anomaly: "webcam_anomaly",
  snapshot: "snapshot",
  screen_capture: "screen_capture",
  reference_photo: "reference_photo",
};

export function defaultSeverityForEventType(
  type: TelemetryEventType,
  metadata?: Record<string, unknown>
): EventSeverity {
  switch (type) {
    case "stream_tamper":
    case "fullscreen_exit":
    case "webcam_anomaly":
      return "High";
    case "integrity_blur":
    case "devtools_shortcut":
    case "audio_anomaly":
      return "Medium";
    case "clipboard_paste": {
      const len = Number(metadata?.payloadLength ?? 0);
      return len > LARGE_PASTE_CHAR_THRESHOLD ? "High" : "Medium";
    }
    case "clipboard_blocked":
      return "Medium";
    case "integrity_focus":
    case "fullscreen_enter":
    case "snapshot":
    case "screen_capture":
    case "reference_photo":
    case "corrupt":
    default:
      return "Low";
  }
}

function isValidSeverity(val: unknown): val is EventSeverity {
  return val === "High" || val === "Medium" || val === "Low";
}

export function normalizeTelemetryEvent(
  raw: TelemetryEventInput,
  sessionId: string,
  sequence: number,
  generateId: () => string
): TelemetryEvent {
  try {
    const mappedType = typeof raw?.type === "string" ? VALID_EVENT_TYPES[raw.type] : undefined;
    const parsedTime =
      raw?.timestamp !== undefined ? new Date(raw.timestamp) : new Date();
    const hasValidTime = !Number.isNaN(parsedTime.getTime());

    if (!mappedType || !hasValidTime) {
      return {
        id: generateId(),
        sessionId,
        type: "corrupt",
        severity: "Low",
        timestamp: hasValidTime ? parsedTime.toISOString() : new Date().toISOString(),
        sequence,
        durationMs: null,
        evidenceUrl: null,
        metadata: {
          rawError: !mappedType
            ? `Unknown telemetry event type: ${String(raw?.type)}`
            : `Invalid timestamp: ${String(raw?.timestamp)}`,
        },
        corrupt: true,
      };
    }

    const meta =
      raw.metadata && typeof raw.metadata === "object" && !Array.isArray(raw.metadata)
        ? { ...raw.metadata }
        : {};

    if (mappedType === "clipboard_paste") {
      const len = Number(meta.payloadLength ?? 0);
      meta.payloadLength = Number.isFinite(len) && len >= 0 ? Math.floor(len) : 0;
    }

    const durationMs =
      typeof raw.durationMs === "number" && Number.isFinite(raw.durationMs) && raw.durationMs >= 0
        ? Math.round(raw.durationMs)
        : null;

    const evidenceUrl =
      typeof raw.evidenceUrl === "string" && raw.evidenceUrl.trim()
        ? raw.evidenceUrl.trim()
        : null;

    const severity = isValidSeverity(raw.severity)
      ? raw.severity
      : defaultSeverityForEventType(mappedType, meta);

    return {
      id: generateId(),
      sessionId,
      type: mappedType,
      severity,
      timestamp: parsedTime.toISOString(),
      sequence,
      durationMs,
      evidenceUrl,
      metadata: meta,
      corrupt: false,
    };
  } catch (err) {
    return {
      id: generateId(),
      sessionId,
      type: "corrupt",
      severity: "Low",
      timestamp: new Date().toISOString(),
      sequence,
      durationMs: null,
      evidenceUrl: null,
      metadata: {
        rawError: err instanceof Error ? err.message : "Malformed telemetry payload",
      },
      corrupt: true,
    };
  }
}

export function safeParseStoredEvent(row: {
  id: string;
  sessionId: string;
  type: string;
  severity?: string;
  timestamp: string;
  sequence: number;
  durationMs?: number | null;
  evidenceUrl?: string | null;
  metadataJson: string;
}): TelemetryEvent {
  let parsedMeta: Record<string, unknown> = {};
  let isCorrupt = row.type === "corrupt";
  let rawError: string | undefined;

  try {
    const parsed = JSON.parse(row.metadataJson || "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      parsedMeta = parsed;
    } else {
      isCorrupt = true;
      rawError = "Metadata JSON is not an object";
    }
  } catch {
    isCorrupt = true;
    rawError = "Corrupt metadata JSON";
  }

  const validType = VALID_EVENT_TYPES[row.type];
  const dateOk = !Number.isNaN(new Date(row.timestamp).getTime());

  if (!validType || !dateOk || isCorrupt) {
    return {
      id: row.id,
      sessionId: row.sessionId,
      type: "corrupt",
      severity: "Low",
      timestamp: dateOk ? row.timestamp : new Date(0).toISOString(),
      sequence: row.sequence,
      durationMs: null,
      evidenceUrl: null,
      metadata: {
        ...parsedMeta,
        rawError:
          rawError ??
          (typeof parsedMeta.rawError === "string"
            ? parsedMeta.rawError
            : "Unrecognized or corrupt event record"),
      },
      corrupt: true,
    };
  }

  const severity = isValidSeverity(row.severity)
    ? row.severity
    : defaultSeverityForEventType(validType, parsedMeta);

  return {
    id: row.id,
    sessionId: row.sessionId,
    type: validType,
    severity,
    timestamp: row.timestamp,
    sequence: row.sequence,
    durationMs: row.durationMs ?? null,
    evidenceUrl: row.evidenceUrl ?? null,
    metadata: parsedMeta,
    corrupt: false,
  };
}

export function evaluateStrikePolicy(
  highSeverityCount: number,
  policy: EscalationPolicy = DEFAULT_ESCALATION_POLICY
): { exceeded: boolean; remainingStrikes: number } {
  const remaining = Math.max(0, policy.maxHighViolations - highSeverityCount);
  return {
    exceeded: highSeverityCount >= policy.maxHighViolations,
    remainingStrikes: remaining,
  };
}

export function aggregateAuditSummary(
  events: TelemetryEvent[],
  session: Pick<AssessmentSession, "isLate" | "lateByMs" | "terminatedByStrikePolicy">
): AuditSummary {
  let blurCount = 0;
  let focusCount = 0;
  let totalTabAwayMs = 0;
  let pasteCount = 0;
  let largePasteCount = 0;
  let maxPasteLength = 0;
  let snapshotCount = 0;
  let screenCaptureCount = 0;
  let fullscreenExitCount = 0;
  let streamTamperCount = 0;
  let audioAnomalyCount = 0;
  let webcamAnomalyCount = 0;
  let multiPersonCount = 0;
  let mobilePhoneCount = 0;
  let corruptEventCount = 0;
  let highSeverityCount = 0;
  let mediumSeverityCount = 0;
  let lowSeverityCount = 0;

  for (const event of events) {
    if (event.corrupt || event.type === "corrupt") {
      corruptEventCount += 1;
      lowSeverityCount += 1;
      continue;
    }

    if (event.severity === "High") highSeverityCount += 1;
    else if (event.severity === "Medium") mediumSeverityCount += 1;
    else lowSeverityCount += 1;

    switch (event.type) {
      case "integrity_blur":
        blurCount += 1;
        break;
      case "integrity_focus":
        focusCount += 1;
        if (typeof event.durationMs === "number" && event.durationMs > 0) {
          totalTabAwayMs += event.durationMs;
        }
        break;
      case "clipboard_paste": {
        pasteCount += 1;
        const len = Number(event.metadata?.payloadLength ?? 0);
        if (len > maxPasteLength) maxPasteLength = len;
        if (len > LARGE_PASTE_CHAR_THRESHOLD) {
          largePasteCount += 1;
        }
        break;
      }
      case "snapshot":
        snapshotCount += 1;
        break;
      case "screen_capture":
        screenCaptureCount += 1;
        break;
      case "fullscreen_exit":
        fullscreenExitCount += 1;
        break;
      case "stream_tamper":
        streamTamperCount += 1;
        break;
      case "audio_anomaly":
        audioAnomalyCount += 1;
        break;
      case "webcam_anomaly":
        webcamAnomalyCount += 1;
        if (
          event.metadata?.anomaly === "multiple_faces" ||
          event.metadata?.reason === "multiple_faces"
        ) {
          multiPersonCount += 1;
        }
        if (
          event.metadata?.anomaly === "mobile_phone_detected" ||
          event.metadata?.reason === "mobile_phone_detected"
        ) {
          mobilePhoneCount += 1;
        }
        break;
    }
  }

  const flags: IntegrityFlag[] = [];

  if (session.terminatedByStrikePolicy) {
    flags.push({
      code: "STRIKE_POLICY_LOCKOUT",
      severity: "critical",
      label: "Auto-Locked by Strike Policy",
      detail: `Assessment was automatically locked and submitted after reaching ${DEFAULT_ESCALATION_POLICY.maxHighViolations} High-severity violations.`,
    });
  }

  if (streamTamperCount > 0) {
    flags.push({
      code: "STREAM_TAMPER_DETECTED",
      severity: "critical",
      label: "Stream / Permission Tampering",
      detail: `${streamTamperCount} stream interruption(s) detected (camera, microphone, or screen share stopped/muted).`,
    });
  }

  if (fullscreenExitCount > 0) {
    flags.push({
      code: "FULLSCREEN_EXITS",
      severity: "critical",
      label: "Fullscreen Lock Exited",
      detail: `Candidate exited fullscreen mode ${fullscreenExitCount} time(s).`,
    });
  }

  if (blurCount > TAB_SWITCH_FLAG_THRESHOLD) {
    flags.push({
      code: "EXCESSIVE_TAB_SWITCHES",
      severity: "critical",
      label: "Frequent Tab / Window Switches",
      detail: `Candidate navigated away ${blurCount} times (threshold: >${TAB_SWITCH_FLAG_THRESHOLD}).`,
    });
  }

  if (largePasteCount > 0) {
    flags.push({
      code: "LARGE_PASTE_DETECTED",
      severity: "critical",
      label: "Large External Paste",
      detail: `${largePasteCount} paste event(s) exceeded ${LARGE_PASTE_CHAR_THRESHOLD} characters (max: ${maxPasteLength} chars).`,
    });
  }

  if (multiPersonCount > 0) {
    flags.push({
      code: "MULTI_PERSON_DETECTED",
      severity: "critical",
      label: "Multi-Person Detected",
      detail: `${multiPersonCount} multi-person violation(s) detected in the camera window.`,
    });
  }

  if (mobilePhoneCount > 0) {
    flags.push({
      code: "MOBILE_PHONE_DETECTED",
      severity: "critical",
      label: "Mobile Phone / Unauthorized Device",
      detail: `${mobilePhoneCount} mobile phone or secondary screen detection(s) flagged.`,
    });
  }

  if (webcamAnomalyCount > 0) {
    flags.push({
      code: "WEBCAM_ANOMALIES",
      severity: "critical",
      label: "Camera / Face Tracking Violations",
      detail: `${webcamAnomalyCount} high-severity camera violation(s) detected (candidate moved out of frame, missing face, or multiple faces).`,
    });
  }

  if (audioAnomalyCount > 0) {
    flags.push({
      code: "AUDIO_ANOMALIES",
      severity: "warning",
      label: "Sustained Audio / Voice Activity",
      detail: `${audioAnomalyCount} audio anomaly event(s) exceeded the voice activity threshold.`,
    });
  }

  if (session.isLate) {
    const lateSec = Math.round(session.lateByMs / 1000);
    flags.push({
      code: "LATE_SUBMISSION",
      severity: "warning",
      label: "Late Submission",
      detail: `Submitted ${lateSec}s after the 15-minute deadline + grace threshold.`,
    });
  }

  if (corruptEventCount > 0) {
    flags.push({
      code: "CORRUPT_TELEMETRY",
      severity: "warning",
      label: "Incomplete Telemetry Records",
      detail: `${corruptEventCount} telemetry event(s) failed integrity parsing and rendered with fallback.`,
    });
  }

  const totalFlaggedEvents =
    blurCount +
    largePasteCount +
    fullscreenExitCount +
    streamTamperCount +
    audioAnomalyCount +
    webcamAnomalyCount +
    (session.isLate ? 1 : 0);

  return {
    blurCount,
    focusCount,
    totalTabAwayMs,
    pasteCount,
    largePasteCount,
    maxPasteLength,
    snapshotCount,
    screenCaptureCount,
    fullscreenExitCount,
    streamTamperCount,
    audioAnomalyCount,
    webcamAnomalyCount,
    multiPersonCount,
    mobilePhoneCount,
    corruptEventCount,
    highSeverityCount,
    mediumSeverityCount,
    lowSeverityCount,
    totalFlaggedEvents,
    flags,
  };
}

export function evaluateSubmissionScore(code: string): number {
  const trimmed = code.trim();
  if (!trimmed) return 0;

  let score = 10;
  if (/createRateLimiter|create_rate_limiter|class\s+RateLimiter/.test(trimmed)) score += 15;
  if (/allowRequest|allow_request/.test(trimmed)) score += 15;
  if (/Map|Object|\{\}|defaultdict|HashMap|unordered_map/.test(trimmed)) score += 15;
  if (/windowMs|window_ms/.test(trimmed) && /maxRequests|max_requests/.test(trimmed)) score += 15;
  if (/filter|shift|splice|while|popleft|pop_front/.test(trimmed)) score += 15;
  if (/push|append|push_back/.test(trimmed) && /return\s+(true|True)/.test(trimmed)) score += 15;

  return Math.min(100, score);
}
