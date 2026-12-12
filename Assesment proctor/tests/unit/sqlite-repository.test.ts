import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { SqliteSessionRepository } from "@/lib/repository/session-repository";

describe("SqliteSessionRepository migration & persistence", () => {
  it("migrates a Phase 1 database and handles sessions, events, and media snapshots", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "proctor-sqlite-"));
    const dbPath = path.join(tmpDir, "test.db");

    // Simulate Phase 1 schema without Phase 2 columns or media_snapshots table
    const legacyDb = new DatabaseSync(dbPath);
    legacyDb.exec(`
      CREATE TABLE sessions (
        id TEXT PRIMARY KEY,
        token TEXT UNIQUE NOT NULL,
        candidate_name TEXT NOT NULL,
        candidate_email TEXT NOT NULL,
        consent_accepted INTEGER NOT NULL,
        question_id TEXT NOT NULL,
        started_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        submitted_at TEXT,
        submission_type TEXT,
        submitted_code TEXT NOT NULL DEFAULT '',
        is_late INTEGER NOT NULL DEFAULT 0,
        late_by_ms INTEGER NOT NULL DEFAULT 0,
        score INTEGER,
        status TEXT NOT NULL
      );
      CREATE TABLE telemetry_events (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        type TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        sequence INTEGER NOT NULL DEFAULT 0,
        metadata_json TEXT NOT NULL DEFAULT '{}'
      );
    `);
    legacyDb.close();

    const repo = new SqliteSessionRepository(dbPath);
    const now = new Date().toISOString();
    repo.createSession({
      id: "s-1",
      token: "tok-1",
      candidateName: "Ada",
      candidateEmail: "ada@example.com",
      consentAccepted: true,
      questionId: "q-1",
      startedAt: now,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      submittedAt: null,
      submissionType: null,
      submittedCode: "",
      isLate: false,
      lateByMs: 0,
      score: null,
      status: "In-Progress",
      referencePhotoUrl: "/api/reviewer/media/m-1",
      terminatedByStrikePolicy: false,
    });

    repo.saveMediaSnapshot({
      id: "m-1",
      sessionId: "s-1",
      kind: "reference_photo",
      mimeType: "image/png",
      dataUrl: "data:image/png;base64,AAAA",
      timestamp: now,
    });

    repo.appendEvents([
      {
        id: "e-1",
        sessionId: "s-1",
        type: "fullscreen_exit",
        severity: "High",
        timestamp: now,
        sequence: 0,
        durationMs: 1200,
        evidenceUrl: "/api/reviewer/media/m-1",
        metadata: { source: "test" },
      },
    ]);

    const detail = repo.getReviewerSessionDetail("s-1");
    expect(detail).not.toBeNull();
    expect(detail?.events).toHaveLength(1);
    expect(detail?.events[0].severity).toBe("High");
    expect(detail?.events[0].durationMs).toBe(1200);
    expect(detail?.media).toHaveLength(1);
    expect(repo.getMediaSnapshotById("m-1")?.kind).toBe("reference_photo");

    repo.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
});
