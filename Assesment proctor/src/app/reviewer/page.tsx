"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { RefreshCw, ArrowRight, AlertTriangle, Upload } from "lucide-react";
import { ReviewerSessionListItem, SessionStatus } from "@/lib/types";

function statusBadgeClass(status: SessionStatus): string {
  switch (status) {
    case "Submitted":
      return "badge badge-success";
    case "Expired":
      return "badge badge-danger";
    default:
      return "badge badge-warning";
  }
}

export default function ReviewerRosterPage() {
  const [sessions, setSessions] = useState<ReviewerSessionListItem[]>([]);
  const [filter, setFilter] = useState<"All" | SessionStatus>("All");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchSessions = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/reviewer/sessions", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setSessions(Array.isArray(data.sessions) ? data.sessions : []);
    } catch {
      setError("Failed to load candidate sessions.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchSessions();
  }, [fetchSessions]);

  const filtered =
    filter === "All"
      ? sessions
      : sessions.filter((s) => s.status === filter);

  return (
    <div style={{ maxWidth: "1120px", margin: "40px auto", padding: "0 24px" }}>
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "16px",
          marginBottom: "24px",
        }}
      >
        <div>
          <h1
            style={{
              margin: "0 0 4px",
              fontSize: "1.375rem",
              fontWeight: 600,
              letterSpacing: "-0.02em",
            }}
          >
            Reviewer Dashboard
          </h1>
          <p style={{ margin: 0, fontSize: "0.875rem", color: "var(--text-secondary)" }}>
            Inspect candidate assessment attempts, integrity flags, and code submissions.
          </p>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
          {(["All", "In-Progress", "Submitted", "Expired"] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              className={`btn ${filter === tab ? "btn-primary" : "btn-secondary"}`}
              style={{ minHeight: "34px", padding: "4px 12px", fontSize: "0.8125rem" }}
              onClick={() => setFilter(tab)}
            >
              {tab}
            </button>
          ))}
          <Link
            href="/questions"
            className="btn btn-secondary"
            style={{ minHeight: "34px", padding: "4px 12px", fontSize: "0.8125rem" }}
          >
            <Upload size={14} aria-hidden="true" />
            Upload Questions
          </Link>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ minHeight: "34px", padding: "4px 12px", fontSize: "0.8125rem" }}
            onClick={() => void fetchSessions()}
            disabled={loading}
          >
            <RefreshCw size={14} aria-hidden="true" />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          style={{
            padding: "12px 16px",
            marginBottom: "16px",
            borderRadius: "8px",
            border: "1px solid var(--danger-border)",
            background: "var(--danger-bg)",
            color: "var(--danger)",
            fontSize: "0.875rem",
          }}
        >
          {error}
        </div>
      )}

      <div
        style={{
          background: "var(--surface)",
          border: "1px solid var(--border)",
          borderRadius: "8px",
          overflowX: "auto",
        }}
      >
        <table
          style={{
            width: "100%",
            borderCollapse: "collapse",
            fontSize: "0.875rem",
            textAlign: "left",
          }}
        >
          <thead>
            <tr
              style={{
                borderBottom: "1px solid var(--border)",
                background: "var(--surface-muted)",
                color: "var(--text-secondary)",
                fontSize: "0.75rem",
                textTransform: "uppercase",
                letterSpacing: "0.04em",
              }}
            >
              <th style={{ padding: "12px 16px" }}>Candidate</th>
              <th style={{ padding: "12px 16px" }}>Status</th>
              <th style={{ padding: "12px 16px" }}>Score</th>
              <th style={{ padding: "12px 16px" }}>Flagged Events</th>
              <th style={{ padding: "12px 16px" }}>Started</th>
              <th style={{ padding: "12px 16px", textAlign: "right" }}>Audit</th>
            </tr>
          </thead>
          <tbody>
            {loading && sessions.length === 0 ? (
              <tr>
                <td colSpan={6} style={{ padding: "32px 16px", color: "var(--text-muted)" }}>
                  Loading candidate sessions…
                </td>
              </tr>
            ) : filtered.length === 0 ? (
              <tr>
                <td colSpan={6} style={{ padding: "32px 16px", color: "var(--text-muted)" }}>
                  No candidate sessions found.{" "}
                  <Link href="/" style={{ textDecoration: "underline", color: "var(--text)" }}>
                    Start an assessment
                  </Link>{" "}
                  to see telemetry here.
                </td>
              </tr>
            ) : (
              filtered.map((s) => (
                <tr key={s.id} style={{ borderBottom: "1px solid var(--border)" }}>
                  <td style={{ padding: "14px 16px" }}>
                    <div style={{ fontWeight: 500 }}>{s.candidateName}</div>
                    <div style={{ fontSize: "0.8125rem", color: "var(--text-muted)" }}>
                      {s.candidateEmail}
                    </div>
                  </td>
                  <td style={{ padding: "14px 16px" }}>
                    <span className={statusBadgeClass(s.status)}>{s.status}</span>
                  </td>
                  <td className="mono tabular" style={{ padding: "14px 16px" }}>
                    {s.score !== null ? `${s.score}/100` : "—"}
                  </td>
                  <td style={{ padding: "14px 16px" }}>
                    <span
                      className={`badge ${
                        s.highSeverityCount > 0 || s.flagCount > 0 ? "badge-danger" : ""
                      }`}
                    >
                      {(s.highSeverityCount > 0 || s.flagCount > 0) && (
                        <AlertTriangle size={12} aria-hidden="true" />
                      )}
                      {s.totalFlaggedEvents} events ({s.highSeverityCount} High)
                    </span>
                  </td>
                  <td
                    className="mono"
                    style={{ padding: "14px 16px", fontSize: "0.8125rem", color: "var(--text-secondary)" }}
                  >
                    {new Date(s.startedAt).toLocaleString()}
                  </td>
                  <td style={{ padding: "14px 16px", textAlign: "right" }}>
                    <Link
                      href={`/reviewer/sessions/${s.id}`}
                      className="btn btn-secondary"
                      style={{ minHeight: "32px", padding: "4px 10px", fontSize: "0.8125rem" }}
                    >
                      Inspect
                      <ArrowRight size={14} aria-hidden="true" />
                    </Link>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
