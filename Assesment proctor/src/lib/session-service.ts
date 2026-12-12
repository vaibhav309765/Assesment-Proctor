import crypto from "node:crypto";
import { SupportedLanguage } from "./assessment-prompt";
import { evaluateCodeWithTests } from "./code-evaluator";
import { getQuestionById } from "./question-store";
import {
  ASSESSMENT_DURATION_MS,
  computeSessionStatus,
  evaluateSubmissionTiming,
  getRemainingSeconds,
  normalizeTelemetryEvent,
  validateOnboardingInput,
} from "./proctoring-logic";
import { getSessionRepository } from "./repository";
import { AssessmentSession, MediaSnapshotKind, TelemetryEventInput } from "./types";

export class HttpError extends Error {
  constructor(
    public statusCode: number,
    message: string,
    public details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export function extractSessionToken(
  headers: Headers,
  bodyToken?: unknown
): string | null {
  const headerToken = headers.get("x-session-token");
  if (headerToken && headerToken.trim()) return headerToken.trim();

  const auth = headers.get("authorization");
  if (auth && auth.toLowerCase().startsWith("bearer ")) {
    const token = auth.slice(7).trim();
    if (token) return token;
  }

  if (typeof bodyToken === "string" && bodyToken.trim()) {
    return bodyToken.trim();
  }

  return null;
}

export function startSession(
  input: {
    candidateName?: unknown;
    candidateEmail?: unknown;
    consentAccepted?: unknown;
    referencePhotoDataUrl?: unknown;
    questionId?: unknown;
  },
  nowMs: number = Date.now()
) {
  const validation = validateOnboardingInput(input);
  if (!validation.valid) {
    throw new HttpError(400, validation.error);
  }

  const question = getQuestionById(
    typeof input.questionId === "string" ? input.questionId : null
  );
  const durationMs =
    question.timeLimitMinutes && question.timeLimitMinutes > 0
      ? question.timeLimitMinutes * 60 * 1000
      : ASSESSMENT_DURATION_MS;

  const repo = getSessionRepository();
  const sessionId = crypto.randomUUID();
  const startedAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + durationMs).toISOString();

  let referencePhotoUrl: string | null = null;
  const refDataUrl =
    typeof input.referencePhotoDataUrl === "string" &&
    input.referencePhotoDataUrl.startsWith("data:image/")
      ? input.referencePhotoDataUrl
      : null;

  const session: AssessmentSession = {
    id: sessionId,
    token: crypto.randomUUID(),
    candidateName: validation.name,
    candidateEmail: validation.email,
    consentAccepted: true,
    questionId: question.id,
    startedAt,
    expiresAt,
    submittedAt: null,
    submissionType: null,
    submittedCode: question.starterCode,
    isLate: false,
    lateByMs: 0,
    score: null,
    status: "In-Progress",
    referencePhotoUrl: null,
    terminatedByStrikePolicy: false,
  };

  if (refDataUrl) {
    const mediaId = crypto.randomUUID();
    referencePhotoUrl = `/api/reviewer/media/${mediaId}`;
    session.referencePhotoUrl = referencePhotoUrl;
    repo.createSession(session);
    repo.saveMediaSnapshot({
      id: mediaId,
      sessionId,
      kind: "reference_photo",
      mimeType: refDataUrl.startsWith("data:image/jpeg") ? "image/jpeg" : "image/png",
      dataUrl: refDataUrl,
      timestamp: startedAt,
    });
  } else {
    repo.createSession(session);
  }

  return {
    sessionId: session.id,
    sessionToken: session.token,
    candidateName: session.candidateName,
    candidateEmail: session.candidateEmail,
    startedAt: session.startedAt,
    expiresAt: session.expiresAt,
    referencePhotoUrl,
    durationSeconds: Math.floor(durationMs / 1000),
    question,
  };
}

export function getActiveSessionState(
  sessionId: string,
  token: string | null,
  nowMs: number = Date.now()
) {
  if (!token) {
    throw new HttpError(401, "Missing session token.");
  }

  const repo = getSessionRepository();
  const session = repo.getSessionById(sessionId);
  if (!session || session.token !== token) {
    throw new HttpError(401, "Invalid or expired session token.");
  }

  const status = computeSessionStatus(session, nowMs);
  return {
    sessionId: session.id,
    candidateName: session.candidateName,
    candidateEmail: session.candidateEmail,
    startedAt: session.startedAt,
    expiresAt: session.expiresAt,
    submittedAt: session.submittedAt,
    referencePhotoUrl: session.referencePhotoUrl ?? null,
    status,
    remainingSeconds: session.submittedAt ? 0 : getRemainingSeconds(session.expiresAt, nowMs),
    submittedCode: session.submittedCode,
    question: getQuestionById(session.questionId),
  };
}

export function recordTelemetryEvents(
  token: string | null,
  body: {
    events?: unknown;
    type?: unknown;
    severity?: unknown;
    timestamp?: unknown;
    durationMs?: unknown;
    evidenceUrl?: unknown;
    metadata?: unknown;
  }
) {
  if (!token) {
    throw new HttpError(401, "Missing session token.");
  }

  const repo = getSessionRepository();
  const session = repo.getSessionByToken(token);
  if (!session) {
    throw new HttpError(401, "Invalid session token.");
  }

  if (session.submittedAt) {
    throw new HttpError(409, "Cannot record events after assessment submission.", {
      sessionId: session.id,
      submittedAt: session.submittedAt,
    });
  }

  const rawList: TelemetryEventInput[] = Array.isArray(body.events)
    ? (body.events as TelemetryEventInput[])
    : body.type !== undefined
      ? [
          {
            type: String(body.type),
            severity: body.severity as TelemetryEventInput["severity"],
            timestamp: body.timestamp as string | number | undefined,
            durationMs: typeof body.durationMs === "number" ? body.durationMs : null,
            evidenceUrl: typeof body.evidenceUrl === "string" ? body.evidenceUrl : null,
            metadata:
              body.metadata && typeof body.metadata === "object"
                ? (body.metadata as Record<string, unknown>)
                : undefined,
          },
        ]
      : [];

  if (rawList.length === 0) {
    throw new HttpError(400, "No telemetry events provided.");
  }

  const normalized = rawList.map((raw, idx) =>
    normalizeTelemetryEvent(raw, session.id, idx, () => crypto.randomUUID())
  );

  repo.appendEvents(normalized);

  return {
    accepted: normalized.length,
    sessionId: session.id,
  };
}

export function recordMediaSnapshot(
  token: string | null,
  body: {
    kind?: unknown;
    dataUrl?: unknown;
    timestamp?: unknown;
    logEvent?: unknown;
    metadata?: unknown;
  }
) {
  if (!token) {
    throw new HttpError(401, "Missing session token.");
  }

  const repo = getSessionRepository();
  const session = repo.getSessionByToken(token);
  if (!session) {
    throw new HttpError(401, "Invalid session token.");
  }

  if (session.submittedAt) {
    throw new HttpError(409, "Cannot upload media after assessment submission.");
  }

  const kind: MediaSnapshotKind =
    body.kind === "screen" || body.kind === "reference_photo" ? body.kind : "webcam";
  const dataUrl = typeof body.dataUrl === "string" ? body.dataUrl : "";

  if (!dataUrl.startsWith("data:image/")) {
    throw new HttpError(400, "Invalid image dataUrl.");
  }

  const parsedTime =
    body.timestamp !== undefined ? new Date(String(body.timestamp)) : new Date();
  const timestamp = Number.isNaN(parsedTime.getTime())
    ? new Date().toISOString()
    : parsedTime.toISOString();

  const mediaId = crypto.randomUUID();
  const mimeType = dataUrl.startsWith("data:image/jpeg") ? "image/jpeg" : "image/png";

  repo.saveMediaSnapshot({
    id: mediaId,
    sessionId: session.id,
    kind,
    mimeType,
    dataUrl,
    timestamp,
  });

  const evidenceUrl = `/api/reviewer/media/${mediaId}`;

  if (body.logEvent !== false) {
    const eventType =
      kind === "screen"
        ? "screen_capture"
        : kind === "reference_photo"
          ? "reference_photo"
          : "snapshot";
    const ev = normalizeTelemetryEvent(
      {
        type: eventType,
        severity: "Low",
        timestamp,
        evidenceUrl,
        metadata:
          body.metadata && typeof body.metadata === "object"
            ? (body.metadata as Record<string, unknown>)
            : { kind },
      },
      session.id,
      0,
      () => crypto.randomUUID()
    );
    repo.appendEvents([ev]);
  }

  return {
    mediaId,
    evidenceUrl,
    timestamp,
  };
}

export function submitAssessment(
  token: string | null,
  body: {
    code?: unknown;
    language?: unknown;
    submissionType?: unknown;
  },
  nowMs: number = Date.now()
) {
  if (!token) {
    throw new HttpError(401, "Missing session token.");
  }

  const repo = getSessionRepository();
  const session = repo.getSessionByToken(token);
  if (!session) {
    throw new HttpError(401, "Invalid session token.");
  }

  // UC-05: Idempotency / Double-submit prevention
  if (session.submittedAt) {
    throw new HttpError(409, "Assessment has already been submitted.", {
      sessionId: session.id,
      status: session.status,
      submittedAt: session.submittedAt,
      score: session.score,
    });
  }

  const code = typeof body.code === "string" ? body.code : "";
  const validLanguages = new Set<SupportedLanguage>([
    "javascript",
    "typescript",
    "python",
    "java",
    "cpp",
  ]);
  const language: SupportedLanguage = validLanguages.has(body.language as SupportedLanguage)
    ? (body.language as SupportedLanguage)
    : "javascript";

  const submissionType =
    body.submissionType === "auto"
      ? "auto"
      : body.submissionType === "strike_lock"
        ? "strike_lock"
        : "manual";

  const timing = evaluateSubmissionTiming(session.expiresAt, nowMs);
  const question = getQuestionById(session.questionId);
  const evaluation = evaluateCodeWithTests(code, language, question);
  const score = evaluation.score;
  const submittedAt = new Date(nowMs).toISOString();

  const updated = repo.finalizeSession(session.id, {
    submittedAt,
    submissionType,
    submittedCode: code,
    isLate: timing.isLate,
    lateByMs: timing.lateByMs,
    score,
    status: timing.finalStatus,
    terminatedByStrikePolicy: submissionType === "strike_lock",
  });

  if (!updated) {
    throw new HttpError(500, "Failed to finalize assessment session.");
  }

  return {
    sessionId: updated.id,
    status: updated.status,
    submittedAt: updated.submittedAt,
    submissionType: updated.submissionType,
    isLate: updated.isLate,
    lateByMs: updated.lateByMs,
    score: updated.score,
    evaluation,
    terminatedByStrikePolicy: updated.terminatedByStrikePolicy ?? false,
  };
}
