"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  Clipboard,
  Eye,
  EyeOff,
  FileWarning,
  Maximize2,
  Mic,
  Monitor,
  ShieldAlert,
} from "lucide-react";
import { EventSeverity, ReviewerSessionDetail, TelemetryEvent } from "@/lib/types";

function severityBadgeClass(sev: EventSeverity): string {
  if (sev === "High") return "badge badge-danger";
  if (sev === "Medium") return "badge badge-warning";
  return "badge";
}

function renderEventBadge(event: TelemetryEvent) {
  if (event.corrupt || event.type === "corrupt") {
    return (
      <span className="badge badge-danger">
        <FileWarning size={12} aria-hidden="true" />
        Corrupt Event
      </span>
    );
  }
  switch (event.type) {
    case "integrity_blur":
      return (
        <span className="badge badge-warning">
          <EyeOff size={12} aria-hidden="true" />
          Tab / Window Blur
        </span>
      );
    case "integrity_focus":
      return (
        <span className="badge">
          <Eye size={12} aria-hidden="true" />
          Focus Regained
        </span>
      );
    case "clipboard_paste": {
      const len = Number(event.metadata?.payloadLength ?? 0);
      return (
        <span className={`badge ${len > 100 ? "badge-danger" : "badge-warning"}`}>
          <Clipboard size={12} aria-hidden="true" />
          Paste ({len} chars)
        </span>
      );
    }
    case "clipboard_blocked":
      return (
        <span className="badge badge-warning">
          <Clipboard size={12} aria-hidden="true" />
          Clipboard / Context Blocked
        </span>
      );
    case "devtools_shortcut":
      return (
        <span className="badge badge-warning">
          <ShieldAlert size={12} aria-hidden="true" />
          DevTools Shortcut
        </span>
      );
    case "fullscreen_exit":
      return (
        <span className="badge badge-danger">
          <Maximize2 size={12} aria-hidden="true" />
          Fullscreen Exit
        </span>
      );
    case "fullscreen_enter":
      return (
        <span className="badge">
          <Maximize2 size={12} aria-hidden="true" />
          Fullscreen Restored
        </span>
      );
    case "stream_tamper":
      return (
        <span className="badge badge-danger">
          <ShieldAlert size={12} aria-hidden="true" />
          Stream Tamper
        </span>
      );
    case "audio_anomaly":
      return (
        <span className="badge badge-warning">
          <Mic size={12} aria-hidden="true" />
          Audio / Voice Anomaly
        </span>
      );
    case "webcam_anomaly": {
      const anomaly = event.metadata?.anomaly ?? event.metadata?.reason;
      const label =
        anomaly === "multiple_faces"
          ? "Multi-Person Detected"
          : anomaly === "mobile_phone_detected"
            ? "Mobile Phone Detected"
            : anomaly === "out_of_frame"
              ? "Out of Camera Frame"
              : anomaly === "looking_away"
                ? "Not Facing Camera"
                : "Camera / Face Violation";
      return (
        <span className="badge badge-danger">
          <Camera size={12} aria-hidden="true" />
          {label}
        </span>
      );
    }
    case "screen_capture":
      return (
        <span className="badge">
          <Monitor size={12} aria-hidden="true" />
          Screen Capture
        </span>
      );
    case "snapshot":
    case "reference_photo":
    default:
      return (
        <span className="badge">
          <Camera size={12} aria-hidden="true" />
          Webcam Snapshot
        </span>
      );
  }
}

export default function ReviewerSessionDetailPage() {
  const params = useParams<{ id: string }>();
  const sessionId = params?.id;

  const [detail, setDetail] = useState<ReviewerSessionDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/reviewer/sessions/${sessionId}`, {
          cache: "no-store",
        });
        if (res.status === 404) throw new Error("Session not found.");
        if (!res.ok) throw new Error(`Failed to load session (HTTP ${res.status}).`);
        const data = (await res.json()) as ReviewerSessionDetail;
        if (!cancelled) setDetail(data);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Unable to load session.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  if (loading) {
    return (
      <div style={{ maxWidth: "1120px", margin: "40px auto", padding: "0 24px" }}>
        <p style={{ color: "var(--text-muted)", fontSize: "0.875rem" }}>
          Loading proctor integrity report…
        </p>
      </div>
    );
  }

  if (error || !detail) {
    return (
      <div style={{ maxWidth: "720px", margin: "48px auto", padding: "0 24px" }}>
        <Link
          href="/reviewer"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "6px",
            fontSize: "0.875rem",
            color: "var(--text-secondary)",
            marginBottom: "16px",
          }}
        >
          <ArrowLeft size={14} aria-hidden="true" />
          Back to Reviewer Dashboard
        </Link>
        <div
          role="alert"
          style={{
            padding: "16px",
            borderRadius: "8px",
            border: "1px solid var(--danger-border)",
            background: "var(--danger-bg)",
            color: "var(--danger)",
          }}
        >
          {error ?? "Session not found."}
        </div>
      </div>
    );
  }

  const { session, events, media, audit } = detail;
  const codeLines = (session.submittedCode || "").split("\n");

  return (
    <div className="page-transition" style={{ maxWidth: "1200px", margin: "32px auto 64px", padding: "0 24px" }}>
      <Link
        href="/reviewer"
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: "6px",
          fontSize: "0.875rem",
          color: "var(--text-secondary)",
          marginBottom: "16px",
        }}
      >
        <ArrowLeft size={14} aria-hidden="true" />
        Back to Reviewer Dashboard
      </Link>

      {/* Integrity Summary Header */}
      <section
        style={{
          background: "var(--surface)",
          border: "1px solid var(--border)",
          borderRadius: "8px",
          padding: "20px 24px",
          marginBottom: "20px",
        }}
      >
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: "16px",
          }}
        >
          <div style={{ display: "flex", gap: "16px", alignItems: "center" }}>
            {session.referencePhotoUrl && (
              <img
                src={session.referencePhotoUrl}
                alt="Candidate Reference Photo ID"
                style={{
                  width: "88px",
                  height: "60px",
                  objectFit: "cover",
                  borderRadius: "6px",
                  border: "1px solid var(--border)",
                }}
              />
            )}
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "4px" }}>
                <h1 style={{ margin: 0, fontSize: "1.25rem", fontWeight: 600 }}>
                  {session.candidateName}
                </h1>
                <span
                  className={`badge ${
                    session.status === "Submitted"
                      ? "badge-success"
                      : session.status === "Expired"
                        ? "badge-danger"
                        : "badge-warning"
                  }`}
                >
                  {session.status}
                </span>
              </div>
              <div style={{ fontSize: "0.875rem", color: "var(--text-secondary)" }}>
                {session.candidateEmail} · <span className="mono">{session.id}</span>
              </div>
            </div>
          </div>

          <div
            style={{
              display: "flex",
              gap: "20px",
              fontSize: "0.8125rem",
              color: "var(--text-secondary)",
            }}
          >
            <div>
              <div style={{ color: "var(--text-muted)" }}>Score</div>
              <div className="mono" style={{ fontWeight: 600, fontSize: "1rem", color: "var(--text)" }}>
                {session.score !== null ? `${session.score}/100` : "Pending"}
              </div>
            </div>
            <div>
              <div style={{ color: "var(--text-muted)" }}>Severity (H / M / L)</div>
              <div className="mono" style={{ fontWeight: 600, fontSize: "1rem", color: "var(--text)" }}>
                {audit.highSeverityCount} / {audit.mediumSeverityCount} / {audit.lowSeverityCount}
              </div>
            </div>
            <div>
              <div style={{ color: "var(--text-muted)" }}>Submitted</div>
              <div className="mono">
                {session.submittedAt
                  ? `${new Date(session.submittedAt).toLocaleTimeString()} (${session.submissionType})`
                  : "Not yet"}
              </div>
            </div>
          </div>
        </div>

        {/* Summary Metrics */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))",
            gap: "12px",
            marginTop: "20px",
            paddingTop: "16px",
            borderTop: "1px solid var(--border)",
          }}
        >
          <div>
            <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>Tab Blurs</div>
            <div className="mono" style={{ fontSize: "1.125rem", fontWeight: 600 }}>
              {audit.blurCount} ({Math.round(audit.totalTabAwayMs / 1000)}s away)
            </div>
          </div>
          <div>
            <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>Fullscreen Exits</div>
            <div className="mono" style={{ fontSize: "1.125rem", fontWeight: 600 }}>
              {audit.fullscreenExitCount}
            </div>
          </div>
          <div>
            <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>Stream Tampers</div>
            <div className="mono" style={{ fontSize: "1.125rem", fontWeight: 600 }}>
              {audit.streamTamperCount}
            </div>
          </div>
          <div>
            <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>Face / Camera Violations</div>
            <div className="mono" style={{ fontSize: "1.125rem", fontWeight: 600 }}>
              {audit.webcamAnomalyCount}
            </div>
          </div>
          <div>
            <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>Multi-Person</div>
            <div className="mono" style={{ fontSize: "1.125rem", fontWeight: 600 }}>
              {audit.multiPersonCount}
            </div>
          </div>
          <div>
            <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>Mobile Phone</div>
            <div className="mono" style={{ fontSize: "1.125rem", fontWeight: 600 }}>
              {audit.mobilePhoneCount}
            </div>
          </div>
          <div>
            <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>Audio Anomalies</div>
            <div className="mono" style={{ fontSize: "1.125rem", fontWeight: 600 }}>
              {audit.audioAnomalyCount}
            </div>
          </div>
          <div>
            <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>Max Paste</div>
            <div className="mono" style={{ fontSize: "1.125rem", fontWeight: 600 }}>
              {audit.maxPasteLength} chars
            </div>
          </div>
          <div>
            <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>Media Captures</div>
            <div className="mono" style={{ fontSize: "1.125rem", fontWeight: 600 }}>
              {media?.length ?? audit.snapshotCount + audit.screenCaptureCount}
            </div>
          </div>
        </div>

        {/* Summary Flags */}
        {audit.flags.length > 0 && (
          <div style={{ marginTop: "16px", display: "flex", flexDirection: "column", gap: "8px" }}>
            {audit.flags.map((flag) => (
              <div
                key={flag.code}
                role="status"
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "10px",
                  padding: "10px 12px",
                  borderRadius: "6px",
                  border: `1px solid ${
                    flag.severity === "critical"
                      ? "var(--danger-border)"
                      : "var(--warning-border)"
                  }`,
                  background:
                    flag.severity === "critical" ? "var(--danger-bg)" : "var(--warning-bg)",
                  color: flag.severity === "critical" ? "var(--danger)" : "var(--warning)",
                  fontSize: "0.875rem",
                }}
              >
                <AlertTriangle size={16} aria-hidden="true" />
                <div>
                  <strong>{flag.label}:</strong> {flag.detail}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Two-Column Audit Body: Code + Chronological Telemetry */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "minmax(320px, 1.15fr) minmax(300px, 1fr)",
          gap: "20px",
          alignItems: "start",
        }}
      >
        <section
          aria-labelledby="submitted-code-heading"
          style={{
            background: "var(--surface)",
            border: "1px solid var(--border)",
            borderRadius: "8px",
            overflow: "hidden",
          }}
        >
          <div
            id="submitted-code-heading"
            style={{
              padding: "12px 16px",
              borderBottom: "1px solid var(--border)",
              background: "var(--surface-muted)",
              fontSize: "0.875rem",
              fontWeight: 600,
            }}
          >
            Submitted Code
          </div>
          <div style={{ overflowX: "auto", padding: "12px 0" }}>
            {session.submittedCode ? (
              <pre className="mono" style={{ margin: 0, fontSize: "0.8125rem", lineHeight: 1.6 }}>
                {codeLines.map((line, i) => (
                  <div key={i} style={{ display: "flex", padding: "0 16px" }}>
                    <span
                      aria-hidden="true"
                      style={{ minWidth: "36px", color: "var(--text-muted)", userSelect: "none" }}
                    >
                      {i + 1}
                    </span>
                    <span style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                      {line || " "}
                    </span>
                  </div>
                ))}
              </pre>
            ) : (
              <p style={{ padding: "16px", margin: 0, color: "var(--text-muted)", fontSize: "0.875rem" }}>
                No code submitted.
              </p>
            )}
          </div>
        </section>

        <section
          aria-labelledby="timeline-heading"
          style={{
            background: "var(--surface)",
            border: "1px solid var(--border)",
            borderRadius: "8px",
            overflow: "hidden",
          }}
        >
          <div
            id="timeline-heading"
            style={{
              padding: "12px 16px",
              borderBottom: "1px solid var(--border)",
              background: "var(--surface-muted)",
              fontSize: "0.875rem",
              fontWeight: 600,
              display: "flex",
              justifyContent: "space-between",
            }}
          >
            <span>Chronological Integrity Timeline</span>
            <span className="mono" style={{ fontWeight: 400, color: "var(--text-muted)" }}>
              {events.length} events
            </span>
          </div>

          <div style={{ maxHeight: "560px", overflowY: "auto" }}>
            {events.length === 0 ? (
              <p style={{ padding: "20px 16px", margin: 0, color: "var(--text-muted)", fontSize: "0.875rem" }}>
                No telemetry events recorded for this session.
              </p>
            ) : (
              <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
                {events.map((ev) => (
                  <li
                    key={ev.id}
                    style={{
                      padding: "12px 16px",
                      borderBottom: "1px solid var(--border)",
                      fontSize: "0.8125rem",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "8px",
                        marginBottom: "6px",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                        {renderEventBadge(ev)}
                        <span className={severityBadgeClass(ev.severity)}>
                          {ev.severity}
                        </span>
                        {typeof ev.durationMs === "number" && ev.durationMs > 0 && (
                          <span className="mono" style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>
                            {(ev.durationMs / 1000).toFixed(1)}s
                          </span>
                        )}
                      </div>
                      <span className="mono" style={{ color: "var(--text-muted)", fontSize: "0.75rem" }}>
                        {new Date(ev.timestamp).toLocaleTimeString()}
                      </span>
                    </div>

                    {ev.corrupt || ev.type === "corrupt" ? (
                      <div
                        style={{
                          padding: "8px 10px",
                          background: "var(--danger-bg)",
                          border: "1px solid var(--danger-border)",
                          borderRadius: "4px",
                          color: "var(--danger)",
                          fontSize: "0.75rem",
                        }}
                      >
                        Fallback indicator: Corrupt or incomplete telemetry payload (
                        {String(ev.metadata?.rawError ?? "unparseable record")})
                      </div>
                    ) : (
                      <>
                        {ev.type === "clipboard_paste" && typeof ev.metadata?.preview === "string" && (
                          <div
                            className="mono"
                            style={{
                              padding: "6px 8px",
                              background: "var(--surface-muted)",
                              borderRadius: "4px",
                              color: "var(--text-secondary)",
                              fontSize: "0.75rem",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            }}
                          >
                            Preview: {ev.metadata.preview || "(empty)"}
                          </div>
                        )}
                        {ev.type === "webcam_anomaly" && typeof ev.metadata?.detail === "string" && (
                          <div
                            style={{
                              padding: "6px 8px",
                              background: "var(--danger-bg)",
                              border: "1px solid var(--danger-border)",
                              borderRadius: "4px",
                              color: "var(--danger)",
                              fontSize: "0.75rem",
                              marginBottom: "6px",
                            }}
                          >
                            {ev.metadata.detail}
                            {typeof ev.metadata?.confidence === "number" && (
                              <span className="mono" style={{ marginLeft: "8px", opacity: 0.85 }}>
                                ({Math.round(ev.metadata.confidence * 100)}% conf.)
                              </span>
                            )}
                          </div>
                        )}
                        {(ev.evidenceUrl || ev.metadata?.imageDataUrl) && (
                          <img
                            src={ev.evidenceUrl ?? String(ev.metadata.imageDataUrl)}
                            alt="Proctoring evidence capture"
                            style={{
                              marginTop: "6px",
                              width: "180px",
                              height: "100px",
                              objectFit: "cover",
                              borderRadius: "4px",
                              border: "1px solid var(--border)",
                            }}
                          />
                        )}
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
