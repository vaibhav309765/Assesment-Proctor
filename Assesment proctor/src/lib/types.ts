export type SessionStatus = "In-Progress" | "Submitted" | "Expired";

export type EventSeverity = "High" | "Medium" | "Low";

export type TelemetryEventType =
  | "integrity_blur"
  | "integrity_focus"
  | "clipboard_paste"
  | "clipboard_blocked"
  | "devtools_shortcut"
  | "fullscreen_exit"
  | "fullscreen_enter"
  | "stream_tamper"
  | "audio_anomaly"
  | "webcam_anomaly"
  | "snapshot"
  | "screen_capture"
  | "reference_photo"
  | "corrupt";

export interface TelemetryEventInput {
  type: string;
  severity?: EventSeverity;
  timestamp?: string | number;
  durationMs?: number | null;
  evidenceUrl?: string | null;
  metadata?: Record<string, unknown>;
}

export interface TelemetryEvent {
  id: string;
  sessionId: string;
  type: TelemetryEventType;
  severity: EventSeverity;
  timestamp: string; // ISO-8601 UTC
  sequence: number;
  durationMs?: number | null;
  evidenceUrl?: string | null;
  metadata: {
    payloadLength?: number;
    preview?: string;
    imageDataUrl?: string;
    snapshotIndex?: number;
    source?: string;
    rawError?: string;
    [key: string]: unknown;
  };
  corrupt?: boolean;
}

export type MediaSnapshotKind = "reference_photo" | "webcam" | "screen";

export interface MediaSnapshot {
  id: string;
  sessionId: string;
  kind: MediaSnapshotKind;
  mimeType: string;
  dataUrl: string;
  timestamp: string;
}

export interface AssessmentSession {
  id: string;
  token: string;
  candidateName: string;
  candidateEmail: string;
  consentAccepted: boolean;
  questionId: string;
  startedAt: string; // ISO-8601
  expiresAt: string; // ISO-8601
  submittedAt: string | null;
  submissionType: "manual" | "auto" | "strike_lock" | null;
  submittedCode: string;
  isLate: boolean;
  lateByMs: number;
  score: number | null;
  status: SessionStatus;
  referencePhotoUrl?: string | null;
  terminatedByStrikePolicy?: boolean;
}

export interface IntegrityFlag {
  code:
    | "EXCESSIVE_TAB_SWITCHES"
    | "LARGE_PASTE_DETECTED"
    | "LATE_SUBMISSION"
    | "CORRUPT_TELEMETRY"
    | "FULLSCREEN_EXITS"
    | "STREAM_TAMPER_DETECTED"
    | "AUDIO_ANOMALIES"
    | "WEBCAM_ANOMALIES"
    | "MULTI_PERSON_DETECTED"
    | "MOBILE_PHONE_DETECTED"
    | "STRIKE_POLICY_LOCKOUT";
  severity: "warning" | "critical";
  label: string;
  detail: string;
}

export interface AuditSummary {
  blurCount: number;
  focusCount: number;
  totalTabAwayMs: number;
  pasteCount: number;
  largePasteCount: number;
  maxPasteLength: number;
  snapshotCount: number;
  screenCaptureCount: number;
  fullscreenExitCount: number;
  streamTamperCount: number;
  audioAnomalyCount: number;
  webcamAnomalyCount: number;
  multiPersonCount: number;
  mobilePhoneCount: number;
  corruptEventCount: number;
  highSeverityCount: number;
  mediumSeverityCount: number;
  lowSeverityCount: number;
  totalFlaggedEvents: number;
  flags: IntegrityFlag[];
}

export interface ReviewerSessionListItem {
  id: string;
  candidateName: string;
  candidateEmail: string;
  status: SessionStatus;
  score: number | null;
  startedAt: string;
  expiresAt: string;
  submittedAt: string | null;
  isLate: boolean;
  totalFlaggedEvents: number;
  highSeverityCount: number;
  flagCount: number;
}

export interface ReviewerSessionDetail {
  session: Omit<AssessmentSession, "token">;
  events: TelemetryEvent[];
  media: Array<Omit<MediaSnapshot, "dataUrl"> & { url: string }>;
  audit: AuditSummary;
}

export interface EscalationPolicy {
  maxHighViolations: number;
}
