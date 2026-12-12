"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Maximize2,
  Play,
  RefreshCw,
  Send,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import type { CodeEvaluationResult } from "@/lib/code-evaluator";
import {
  AssessmentQuestion,
  LANGUAGE_OPTIONS,
  SupportedLanguage,
} from "@/lib/assessment-prompt";
import { useProctoringTelemetry } from "@/hooks/useProctoringTelemetry";
import {
  exitDocumentFullscreen,
  requestDocumentFullscreen,
} from "@/lib/fullscreen";
import { CodeEditor } from "./CodeEditor";
import { LiveCameraProctor } from "./LiveCameraProctor";
import { ProctoringStreams, SystemCheckGate } from "./SystemCheckGate";

interface ActiveSession {
  sessionId: string;
  sessionToken: string;
  candidateName: string;
  candidateEmail: string;
  startedAt: string;
  expiresAt: string;
  referencePhotoUrl?: string | null;
  question: AssessmentQuestion;
}

interface SubmissionResult {
  sessionId: string;
  status: "Submitted" | "Expired" | "In-Progress";
  submittedAt: string;
  isLate: boolean;
  score: number | null;
  terminatedByStrikePolicy?: boolean;
}

interface PendingSubmissionCache {
  sessionId: string;
  sessionToken: string;
  code: string;
  submissionType: "manual" | "auto" | "strike_lock";
  cachedAt: string;
}

const ACTIVE_SESSION_STORAGE_KEY = "proctor_active_session";
const PENDING_SUBMISSION_STORAGE_KEY = "proctor_pending_submission";

function formatCountdown(totalSeconds: number): string {
  const clamped = Math.max(0, totalSeconds);
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function StatusDot({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: "5px",
        fontSize: "0.75rem",
        color: ok ? "var(--text-secondary)" : "var(--danger)",
        fontWeight: ok ? 500 : 600,
      }}
    >
      <span
        aria-hidden="true"
        style={{
          width: "7px",
          height: "7px",
          borderRadius: "9999px",
          backgroundColor: ok ? "#16a34a" : "#dc2626",
        }}
      />
      {label}
    </span>
  );
}

export function CandidateAssessment() {
  const [onboardingError, setOnboardingError] = useState<string | null>(null);
  const [isStarting, setIsStarting] = useState(false);

  const [session, setSession] = useState<ActiveSession | null>(null);
  const [streams, setStreams] = useState<ProctoringStreams | null>(null);
  const [language, setLanguage] = useState<SupportedLanguage>("javascript");
  const [code, setCode] = useState("");
  const draftsByLangRef = useRef<Partial<Record<SupportedLanguage, string>>>({});
  const [isRunningTests, setIsRunningTests] = useState(false);
  const [evalResult, setEvalResult] = useState<CodeEvaluationResult | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(15 * 60);
  const [isLocked, setIsLocked] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const [pendingRetry, setPendingRetry] = useState<PendingSubmissionCache | null>(null);
  const [result, setResult] = useState<SubmissionResult | null>(null);
  const [isRestoring, setIsRestoring] = useState(true);
  const [reEnableError, setReEnableError] = useState<string | null>(null);

  const submittingRef = useRef(false);
  const autoSubmittedRef = useRef(false);
  const codeRef = useRef(code);
  codeRef.current = code;
  const languageRef = useRef<SupportedLanguage>(language);
  languageRef.current = language;

  const stopAllStreams = useCallback((target: ProctoringStreams | null) => {
    if (!target) return;
    target.webcamStream.getTracks().forEach((t) => t.stop());
    target.micStream.getTracks().forEach((t) => t.stop());
    target.screenStream.getTracks().forEach((t) => t.stop());
  }, []);

  const executeSubmission = useCallback(
    async (
      targetSessionId: string,
      targetToken: string,
      targetCode: string,
      submissionType: "manual" | "auto" | "strike_lock",
      flushFn?: () => Promise<void>
    ) => {
      if (submittingRef.current) return;
      submittingRef.current = true;
      setIsSubmitting(true);
      setSubmissionError(null);

      try {
        if (flushFn) await flushFn();

        const res = await fetch("/api/sessions/submit", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-session-token": targetToken,
          },
          body: JSON.stringify({
            code: targetCode,
            language: languageRef.current,
            submissionType,
          }),
        });

        const payload = await res.json().catch(() => ({}));

        if (res.ok || res.status === 409) {
          localStorage.removeItem(PENDING_SUBMISSION_STORAGE_KEY);
          localStorage.removeItem(`proctor_draft_${targetSessionId}`);
          sessionStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
          setPendingRetry(null);
          setStreams((prev) => {
            stopAllStreams(prev);
            return null;
          });
          void exitDocumentFullscreen();
          setResult({
            sessionId: payload.sessionId ?? targetSessionId,
            status: payload.status ?? "Submitted",
            submittedAt: payload.submittedAt ?? new Date().toISOString(),
            isLate: Boolean(payload.isLate),
            score: typeof payload.score === "number" ? payload.score : null,
            terminatedByStrikePolicy: Boolean(payload.terminatedByStrikePolicy),
          });
          return;
        }

        throw new Error(payload.error || `Submission failed (HTTP ${res.status})`);
      } catch (err) {
        const cached: PendingSubmissionCache = {
          sessionId: targetSessionId,
          sessionToken: targetToken,
          code: targetCode,
          submissionType,
          cachedAt: new Date().toISOString(),
        };
        try {
          localStorage.setItem(PENDING_SUBMISSION_STORAGE_KEY, JSON.stringify(cached));
        } catch {
          // Ignore quota error
        }
        setPendingRetry(cached);
        setSubmissionError(
          err instanceof Error
            ? `${err.message}. Your solution is cached locally—please retry when online.`
            : "Network error during submission. Your solution is cached locally."
        );
      } finally {
        submittingRef.current = false;
        setIsSubmitting(false);
      }
    },
    [stopAllStreams]
  );

  const handleStrikeLimit = useCallback(() => {
    if (!session || autoSubmittedRef.current) return;
    autoSubmittedRef.current = true;
    setIsLocked(true);
    void executeSubmission(
      session.sessionId,
      session.sessionToken,
      codeRef.current,
      "strike_lock"
    );
  }, [session, executeSubmission]);

  const isAssessmentActive = Boolean(session && !result && !isLocked);

  // Lock outer page scrolling while the fixed-size exam workspace is visible
  useEffect(() => {
    if (!session || result) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [session, result]);

  const {
    health,
    tamperReason,
    clearTamper,
    warningCount,
    highViolationCount,
    maxHighViolations,
    faceTracking,
    lastWarningToast,
    dismissToast,
    syncFullscreenState,
    recordPasteAttempt,
    flushQueue,
  } = useProctoringTelemetry({
    sessionId: session?.sessionId ?? null,
    sessionToken: session?.sessionToken ?? null,
    referencePhotoUrl: session?.referencePhotoUrl ?? null,
    streams,
    active: isAssessmentActive,
    onStrikeLimitExceeded: handleStrikeLimit,
  });

  // Restore active session or pending offline submission on mount
  useEffect(() => {
    let cancelled = false;
    async function restore() {
      try {
        const pendingRaw = localStorage.getItem(PENDING_SUBMISSION_STORAGE_KEY);
        if (pendingRaw) {
          const parsed = JSON.parse(pendingRaw) as PendingSubmissionCache;
          if (!cancelled) setPendingRetry(parsed);
        }

        const savedRaw = sessionStorage.getItem(ACTIVE_SESSION_STORAGE_KEY);
        if (!savedRaw) return;
        const saved = JSON.parse(savedRaw) as {
          sessionId: string;
          sessionToken: string;
        };
        if (!saved.sessionId || !saved.sessionToken) return;

        const res = await fetch(`/api/sessions/${saved.sessionId}`, {
          headers: { "x-session-token": saved.sessionToken },
        });
        if (!res.ok) {
          sessionStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
          return;
        }
        const data = await res.json();
        if (cancelled) return;

        if (data.submittedAt) {
          setResult({
            sessionId: data.sessionId,
            status: data.status,
            submittedAt: data.submittedAt,
            isLate: data.status === "Expired",
            score: null,
          });
          sessionStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
          return;
        }

        const draftCode =
          localStorage.getItem(`proctor_draft_${data.sessionId}`) ??
          data.question.starterCode;

        setSession({
          sessionId: data.sessionId,
          sessionToken: saved.sessionToken,
          candidateName: data.candidateName,
          candidateEmail: data.candidateEmail,
          startedAt: data.startedAt,
          expiresAt: data.expiresAt,
          referencePhotoUrl: data.referencePhotoUrl ?? null,
          question: data.question,
        });
        setCode(draftCode);
        setRemainingSeconds(data.remainingSeconds);
      } catch {
        // Ignore corrupt local state
      } finally {
        if (!cancelled) setIsRestoring(false);
      }
    }
    void restore();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (session?.sessionId && !result) {
      try {
        localStorage.setItem(`proctor_draft_${session.sessionId}`, code);
      } catch {
        // Ignore
      }
    }
  }, [code, session?.sessionId, result]);

  // Authoritative countdown timer + hard expiration auto-submit
  useEffect(() => {
    if (!session || result) return;

    const tick = () => {
      const expiresMs = new Date(session.expiresAt).getTime();
      const secs = Math.max(0, Math.ceil((expiresMs - Date.now()) / 1000));
      setRemainingSeconds(secs);

      if (secs <= 0 && !autoSubmittedRef.current) {
        autoSubmittedRef.current = true;
        setIsLocked(true);
        void executeSubmission(
          session.sessionId,
          session.sessionToken,
          codeRef.current,
          "auto",
          flushQueue
        );
      }
    };

    tick();
    const interval = setInterval(tick, 250);
    return () => clearInterval(interval);
  }, [session, result, executeSubmission, flushQueue]);

  // Auto-retry cached submission when browser regains connectivity
  useEffect(() => {
    if (!pendingRetry) return;
    const handleOnline = () => {
      void executeSubmission(
        pendingRetry.sessionId,
        pendingRetry.sessionToken,
        pendingRetry.code,
        pendingRetry.submissionType
      );
    };
    window.addEventListener("online", handleOnline);
    return () => window.removeEventListener("online", handleOnline);
  }, [pendingRetry, executeSubmission]);

  const handleLaunchSession = async (params: {
    candidateName: string;
    candidateEmail: string;
    consentAccepted: boolean;
    referencePhotoDataUrl: string;
    questionId?: string;
    streams: ProctoringStreams;
  }) => {
    setOnboardingError(null);
    setIsStarting(true);
    try {
      const res = await fetch("/api/sessions/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          candidateName: params.candidateName,
          candidateEmail: params.candidateEmail,
          consentAccepted: params.consentAccepted,
          referencePhotoDataUrl: params.referencePhotoDataUrl,
          questionId: params.questionId,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        stopAllStreams(params.streams);
        setOnboardingError(data.error || "Unable to start assessment session.");
        return;
      }

      sessionStorage.setItem(
        ACTIVE_SESSION_STORAGE_KEY,
        JSON.stringify({
          sessionId: data.sessionId,
          sessionToken: data.sessionToken,
        })
      );

      setStreams(params.streams);
      setSession({
        sessionId: data.sessionId,
        sessionToken: data.sessionToken,
        candidateName: data.candidateName,
        candidateEmail: data.candidateEmail,
        startedAt: data.startedAt,
        expiresAt: data.expiresAt,
        referencePhotoUrl: data.referencePhotoUrl ?? null,
        question: data.question,
      });
      setCode(data.question.starterCode);
      setRemainingSeconds(data.durationSeconds);
      setIsLocked(false);
      autoSubmittedRef.current = false;
    } catch {
      stopAllStreams(params.streams);
      setOnboardingError("Network error while initializing session. Please try again.");
    } finally {
      setIsStarting(false);
    }
  };

  const handleReEnableStreams = async () => {
    setReEnableError(null);
    try {
      const webcamStream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 360 } },
      });
      const micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const screenStream = await navigator.mediaDevices.getDisplayMedia({
        video: { displaySurface: "monitor" } as MediaTrackConstraints,
        audio: false,
      });

      const videoTrack = screenStream.getVideoTracks()[0];
      const settings = videoTrack?.getSettings?.() as
        | (MediaTrackSettings & { displaySurface?: string })
        | undefined;

      if (settings?.displaySurface && settings.displaySurface !== "monitor") {
        webcamStream.getTracks().forEach((t) => t.stop());
        micStream.getTracks().forEach((t) => t.stop());
        screenStream.getTracks().forEach((t) => t.stop());
        setReEnableError("Please select Entire Screen to resume.");
        return;
      }

      stopAllStreams(streams);
      setStreams({ webcamStream, micStream, screenStream });
      clearTamper();
    } catch {
      setReEnableError("All permissions (Camera, Mic, Entire Screen) are required to resume.");
    }
  };

  const handleRunTests = async () => {
    if (!session || isRunningTests) return;
    setIsRunningTests(true);
    setRunError(null);
    try {
      const res = await fetch("/api/sessions/run", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-session-token": session.sessionToken,
        },
        body: JSON.stringify({ code, language }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setRunError(data.error || `Execution failed (HTTP ${res.status})`);
        return;
      }
      setEvalResult(data as CodeEvaluationResult);
    } catch {
      setRunError("Network error while running test cases.");
    } finally {
      setIsRunningTests(false);
    }
  };

  const handleReturnFullscreen = async () => {
    setReEnableError(null);
    const res = await requestDocumentFullscreen();
    if (!res.ok) {
      setReEnableError(res.error);
      return;
    }
    syncFullscreenState();
  };

  if (isRestoring) {
    return (
      <div style={{ maxWidth: "520px", margin: "72px auto", padding: "0 20px" }}>
        <p style={{ color: "var(--text-muted)", fontSize: "0.875rem" }}>
          Checking active session…
        </p>
      </div>
    );
  }

  // Completed View
  if (result) {
    return (
      <div className="page-transition" style={{ maxWidth: "560px", margin: "64px auto", padding: "0 20px" }}>
        <section
          aria-labelledby="submission-complete-heading"
          style={{
            background: "var(--surface)",
            border: "1px solid var(--border)",
            borderRadius: "10px",
            padding: "32px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "12px" }}>
            <CheckCircle2 size={22} color="var(--success)" aria-hidden="true" />
            <h1
              id="submission-complete-heading"
              style={{ margin: 0, fontSize: "1.25rem", fontWeight: 600 }}
            >
              Assessment Finalized
            </h1>
          </div>

          <p style={{ color: "var(--text-secondary)", fontSize: "0.9375rem", marginTop: 0 }}>
            {result.terminatedByStrikePolicy
              ? "Assessment was automatically locked and submitted due to exceeding the High-severity violation limit."
              : "Your response and proctoring audit log have been finalized."}
          </p>

          <dl
            style={{
              display: "grid",
              gridTemplateColumns: "140px 1fr",
              gap: "10px 16px",
              margin: "24px 0",
              padding: "16px",
              background: "var(--surface-muted)",
              borderRadius: "8px",
              fontSize: "0.875rem",
            }}
          >
            <dt style={{ color: "var(--text-muted)" }}>Session ID</dt>
            <dd className="mono" style={{ margin: 0 }}>
              {result.sessionId}
            </dd>
            <dt style={{ color: "var(--text-muted)" }}>Status</dt>
            <dd style={{ margin: 0 }}>
              <span
                className={`badge ${
                  result.status === "Submitted" ? "badge-success" : "badge-warning"
                }`}
              >
                {result.status}
              </span>
            </dd>
            <dt style={{ color: "var(--text-muted)" }}>Submitted At</dt>
            <dd className="mono" style={{ margin: 0 }}>
              {new Date(result.submittedAt).toLocaleString()}
            </dd>
            {result.score !== null && (
              <>
                <dt style={{ color: "var(--text-muted)" }}>Auto Score</dt>
                <dd className="mono" style={{ margin: 0 }}>
                  {result.score} / 100
                </dd>
              </>
            )}
          </dl>

          <div style={{ display: "flex", gap: "12px", flexWrap: "wrap" }}>
            <Link href={`/reviewer/sessions/${result.sessionId}`} className="btn btn-primary">
              Inspect Proctor Report
            </Link>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                setSession(null);
                setResult(null);
                setCode("");
              }}
            >
              Start New Candidate
            </button>
          </div>
        </section>
      </div>
    );
  }

  // Pre-Exam System Check Gate (Blocking Flow)
  if (!session) {
    return (
      <SystemCheckGate
        onLaunch={handleLaunchSession}
        isStarting={isStarting}
        externalError={onboardingError}
      />
    );
  }

  const timerUrgent = remainingSeconds <= 30;
  const timerWarning = remainingSeconds > 30 && remainingSeconds <= 120;
  const needsFullscreen = !health.fullscreen;
  const isPausedByGate = Boolean(tamperReason || needsFullscreen);

  return (
    <div
      className="page-transition"
      style={{
        height: "calc(100dvh - 56px)",
        maxWidth: "1440px",
        margin: "0 auto",
        padding: "12px 20px 14px",
        position: "relative",
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
      }}
    >
      {/* Live Status Bar */}
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "12px",
          padding: "8px 14px",
          marginBottom: "10px",
          background: "var(--surface)",
          border: "1px solid var(--border)",
          borderRadius: "8px",
          flexShrink: 0,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "14px", flexWrap: "wrap" }}>
          <span style={{ fontWeight: 600, fontSize: "0.9375rem" }}>
            {session.candidateName}
          </span>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "12px",
              padding: "4px 10px",
              background: "var(--surface-muted)",
              borderRadius: "9999px",
            }}
          >
            <StatusDot ok={health.camera} label="Camera" />
            <StatusDot
              ok={
                faceTracking.enabled &&
                faceTracking.status !== "no_face" &&
                faceTracking.status !== "out_of_frame" &&
                faceTracking.status !== "looking_away" &&
                faceTracking.status !== "multiple_faces" &&
                faceTracking.status !== "mobile_phone_detected"
              }
              label="Face Track"
            />
            <StatusDot ok={health.mic} label="Mic" />
            <StatusDot ok={health.screen} label="Screen" />
            <StatusDot ok={health.fullscreen} label="Fullscreen" />
          </div>
          <span
            className={`badge ${
              highViolationCount > 0
                ? "badge-danger"
                : warningCount > 0
                  ? "badge-warning"
                  : ""
            }`}
          >
            <AlertTriangle size={12} aria-hidden="true" />
            Warnings: {warningCount} (Strikes: {highViolationCount}/{maxHighViolations})
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
          <div
            aria-label="Remaining time"
            className={`mono tabular badge ${
              timerUrgent
                ? "badge-danger"
                : timerWarning
                  ? "badge-warning"
                  : ""
            }`}
            style={{ fontSize: "0.9375rem", padding: "6px 12px", fontWeight: 600 }}
          >
            <Clock size={14} aria-hidden="true" />
            <span data-testid="countdown-timer">{formatCountdown(remainingSeconds)}</span>
          </div>

          <button
            type="button"
            className="btn btn-primary"
            disabled={isSubmitting || isLocked}
            onClick={() =>
              void executeSubmission(
                session.sessionId,
                session.sessionToken,
                code,
                "manual",
                flushQueue
              )
            }
          >
            <Send size={14} aria-hidden="true" />
            {isSubmitting ? "Submitting…" : "Submit Assessment"}
          </button>
        </div>
      </div>

      {/* Live Warning Toast */}
      {lastWarningToast && (
        <div
          role="status"
          className="toast-transition"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "12px",
            padding: "10px 14px",
            marginBottom: "14px",
            borderRadius: "8px",
            border: "1px solid var(--warning-border)",
            background: "var(--warning-bg)",
            color: "var(--warning)",
            fontSize: "0.875rem",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <ShieldAlert size={16} aria-hidden="true" />
            <span>{lastWarningToast}</span>
          </div>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ minHeight: "28px", padding: "2px 10px", fontSize: "0.75rem" }}
            onClick={dismissToast}
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Offline Fallback Retry Alert */}
      {(submissionError || pendingRetry) && (
        <div
          role="alert"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "12px",
            padding: "12px 16px",
            marginBottom: "14px",
            borderRadius: "8px",
            border: "1px solid var(--danger-border)",
            background: "var(--danger-bg)",
            color: "var(--danger)",
            fontSize: "0.875rem",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <AlertCircle size={16} aria-hidden="true" />
            <span>
              {submissionError ??
                "Pending offline submission detected. Click Retry to sync with server."}
            </span>
          </div>
          {pendingRetry && (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={isSubmitting}
              onClick={() =>
                void executeSubmission(
                  pendingRetry.sessionId,
                  pendingRetry.sessionToken,
                  pendingRetry.code,
                  pendingRetry.submissionType
                )
              }
            >
              <RefreshCw size={14} aria-hidden="true" />
              Retry Submission
            </button>
          )}
        </div>
      )}

      {/* Workspace Content (Blurred when Stream Tamper or Fullscreen Exit occurs) */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "minmax(280px, 1fr) minmax(360px, 1.35fr)",
          gap: "12px",
          flex: 1,
          minHeight: 0,
          overflow: "hidden",
          alignItems: "stretch",
          filter: isPausedByGate ? "blur(8px)" : "none",
          pointerEvents: isPausedByGate ? "none" : "auto",
          userSelect: isPausedByGate ? "none" : "auto",
        }}
      >
        <article
          aria-labelledby="question-title"
          style={{
            background: "var(--surface)",
            border: "1px solid var(--border)",
            borderRadius: "8px",
            padding: "18px 20px",
            height: "100%",
            minHeight: 0,
            overflowY: "auto",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "8px" }}>
            <span className="badge">{session.question.difficulty}</span>
            <span className="badge">{session.question.language}</span>
          </div>
          <h1
            id="question-title"
            style={{ margin: "0 0 12px", fontSize: "1.125rem", fontWeight: 600 }}
          >
            {session.question.title}
          </h1>
          <p style={{ fontSize: "0.9rem", color: "var(--text-secondary)", marginTop: 0 }}>
            {session.question.prompt}
          </p>

          <h2 style={{ fontSize: "0.875rem", fontWeight: 600, margin: "20px 0 8px" }}>
            Example
          </h2>
          {session.question.examples.map((ex, idx) => (
            <div
              key={idx}
              style={{
                background: "var(--surface-muted)",
                border: "1px solid var(--border)",
                borderRadius: "6px",
                padding: "12px",
                fontSize: "0.8125rem",
                marginBottom: "12px",
              }}
            >
              <pre
                className="mono"
                style={{ margin: "0 0 8px", whiteSpace: "pre-wrap", fontSize: "0.8rem" }}
              >
                {ex.input}
              </pre>
              <div style={{ color: "var(--text-secondary)" }}>
                <strong>Output:</strong> <span className="mono">{ex.output}</span>
              </div>
              <div style={{ color: "var(--text-muted)", marginTop: "4px" }}>
                {ex.explanation}
              </div>
            </div>
          ))}

          <h2 style={{ fontSize: "0.875rem", fontWeight: 600, margin: "18px 0 8px" }}>
            Constraints
          </h2>
          <ul
            style={{
              margin: 0,
              paddingLeft: "18px",
              fontSize: "0.8125rem",
              color: "var(--text-secondary)",
            }}
          >
            {session.question.constraints.map((c, i) => (
              <li key={i} className="mono" style={{ marginBottom: "4px" }}>
                {c}
              </li>
            ))}
          </ul>
        </article>

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "10px",
            height: "100%",
            minHeight: 0,
            overflow: "hidden",
          }}
        >
          <CodeEditor
            value={code}
            onChange={(nextVal) => {
              setCode(nextVal);
              draftsByLangRef.current[language] = nextVal;
            }}
            onPasteTelemetry={recordPasteAttempt}
            disabled={isLocked || isSubmitting || isPausedByGate}
            language={language}
            onLanguageChange={(nextLang) => {
              draftsByLangRef.current[language] = code;
              setLanguage(nextLang);
              setEvalResult(null);
              const fallback =
                session.question.starterCodeByLanguage?.[nextLang] ??
                LANGUAGE_OPTIONS.find((o) => o.id === nextLang)?.starterCode ??
                session.question.starterCode ??
                "";
              setCode(draftsByLangRef.current[nextLang] ?? fallback);
            }}
          />

          {/* Compiler & Test Cases Panel */}
          <section
            aria-label="Test case evaluation"
            style={{
              background: "var(--surface)",
              border: "1px solid var(--border)",
              borderRadius: "8px",
              overflow: "hidden",
              flexShrink: 0,
              maxHeight: "36%",
              display: "flex",
              flexDirection: "column",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "12px",
                padding: "8px 14px",
                borderBottom: "1px solid var(--border)",
                background: "var(--surface-muted)",
                flexShrink: 0,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                <span style={{ fontSize: "0.8125rem", fontWeight: 600 }}>
                  Evaluation Test Cases
                </span>
                {evalResult && (
                  <span
                    className={`badge ${
                      evalResult.passedCount === evalResult.totalCount
                        ? "badge-success"
                        : evalResult.passedCount > 0
                          ? "badge-warning"
                          : "badge-danger"
                    }`}
                  >
                    {evalResult.passedCount}/{evalResult.totalCount} Passed · Score:{" "}
                    {evalResult.score}/100
                  </span>
                )}
              </div>

              <button
                type="button"
                className="btn btn-secondary"
                disabled={isRunningTests || isLocked || isPausedByGate}
                onClick={() => void handleRunTests()}
                style={{ minHeight: "32px", padding: "4px 12px", fontSize: "0.8125rem" }}
              >
                <Play size={13} aria-hidden="true" />
                {isRunningTests ? "Running…" : "Run Tests"}
              </button>
            </div>

            <div
              style={{
                padding: "10px 14px",
                fontSize: "0.8125rem",
                overflowY: "auto",
                minHeight: 0,
              }}
            >
              {runError && (
                <div className="error-msg" role="alert" style={{ marginBottom: "8px" }}>
                  {runError}
                </div>
              )}

              {!evalResult && !runError && (
                <p style={{ margin: 0, color: "var(--text-muted)" }}>
                  Click <strong>Run Tests</strong> to compile and evaluate your code against the{" "}
                  {session.question.testCases?.length
                    ? `${session.question.testCases.length} ${session.question.title}`
                    : session.question.id === "q-rate-limiter-01"
                      ? "5 Sliding Window Rate Limiter"
                      : session.question.title}{" "}
                  test cases.
                </p>
              )}

              {evalResult?.note && (
                <p
                  style={{
                    margin: "0 0 10px",
                    padding: "8px 10px",
                    borderRadius: "6px",
                    background: "var(--warning-bg)",
                    border: "1px solid var(--warning-border)",
                    color: "var(--warning)",
                    fontSize: "0.75rem",
                  }}
                >
                  {evalResult.note}
                </p>
              )}

              {evalResult?.compileError && (
                <pre
                  className="mono"
                  role="alert"
                  style={{
                    margin: "0 0 10px",
                    padding: "10px",
                    borderRadius: "6px",
                    background: "var(--danger-bg)",
                    border: "1px solid var(--danger-border)",
                    color: "var(--danger)",
                    fontSize: "0.75rem",
                    whiteSpace: "pre-wrap",
                  }}
                >
                  Compile Error: {evalResult.compileError}
                </pre>
              )}

              {evalResult && (
                <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: "6px" }}>
                  {evalResult.results.map((tc) => (
                    <li
                      key={tc.id}
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: "2px",
                        padding: "8px 10px",
                        borderRadius: "6px",
                        border: "1px solid var(--border)",
                        background: "var(--bg)",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontWeight: 500 }}>
                          {tc.passed ? (
                            <CheckCircle2 size={14} color="var(--success)" aria-hidden="true" />
                          ) : (
                            <XCircle size={14} color="var(--danger)" aria-hidden="true" />
                          )}
                          {tc.name}
                        </span>
                        <span className={`badge ${tc.passed ? "badge-success" : "badge-danger"}`}>
                          {tc.passed ? "PASS" : "FAIL"}
                        </span>
                      </div>
                      {!tc.passed && (
                        <div className="mono" style={{ fontSize: "0.75rem", color: "var(--text-muted)", marginTop: "2px" }}>
                          Expected: {tc.expected} · Actual: {tc.actual}
                          {tc.error ? ` (${tc.error})` : ""}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        </div>
      </div>

      {/* Live Camera Proctoring Monitor (face tracking active throughout exam) */}
      <LiveCameraProctor
        webcamStream={streams?.webcamStream ?? null}
        faceTracking={faceTracking}
        cameraHealthy={health.camera}
      />

      {/* Blocking Modal: Stream Tamper Guard OR Fullscreen Enforcement */}
      {isPausedByGate && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="lockdown-modal-title"
          className="modal-backdrop-transition"
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(24, 24, 27, 0.72)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "20px",
            zIndex: 50,
          }}
        >
          <div
            className="modal-card-transition"
            style={{
              maxWidth: "440px",
              width: "100%",
              background: "var(--surface)",
              border: "1px solid var(--border)",
              borderRadius: "10px",
              padding: "24px",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "10px" }}>
              <ShieldAlert size={20} color="var(--danger)" aria-hidden="true" />
              <h2 id="lockdown-modal-title" style={{ margin: 0, fontSize: "1.125rem", fontWeight: 600 }}>
                {tamperReason ? "Proctoring Stream Interrupted" : "Fullscreen Required"}
              </h2>
            </div>

            <p style={{ margin: "0 0 18px", fontSize: "0.875rem", color: "var(--text-secondary)" }}>
              {tamperReason
                ? tamperReason
                : "You exited fullscreen mode. This event has been logged as a High-severity violation. Return to fullscreen to continue."}
            </p>

            {reEnableError && (
              <p className="error-msg" style={{ marginBottom: "14px" }}>
                {reEnableError}
              </p>
            )}

            <div style={{ display: "flex", gap: "10px" }}>
              {tamperReason ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ width: "100%" }}
                  onClick={() => void handleReEnableStreams()}
                >
                  Re-enable Camera, Mic &amp; Screen
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ width: "100%" }}
                  onClick={() => void handleReturnFullscreen()}
                >
                  <Maximize2 size={15} aria-hidden="true" />
                  Return to Fullscreen
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
