import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  AssessmentSession,
  MediaSnapshot,
  ReviewerSessionDetail,
  ReviewerSessionListItem,
  TelemetryEvent,
} from "../types";
import {
  aggregateAuditSummary,
  computeSessionStatus,
  safeParseStoredEvent,
} from "../proctoring-logic";

export interface SessionRepository {
  createSession(session: AssessmentSession): AssessmentSession;
  getSessionById(id: string): AssessmentSession | null;
  getSessionByToken(token: string): AssessmentSession | null;
  appendEvents(events: TelemetryEvent[]): void;
  saveMediaSnapshot(snapshot: MediaSnapshot): MediaSnapshot;
  getMediaSnapshotById(id: string): MediaSnapshot | null;
  finalizeSession(
    id: string,
    update: Pick<
      AssessmentSession,
      | "submittedAt"
      | "submissionType"
      | "submittedCode"
      | "isLate"
      | "lateByMs"
      | "score"
      | "status"
      | "terminatedByStrikePolicy"
    >
  ): AssessmentSession | null;
  listReviewerSessions(nowMs?: number): ReviewerSessionListItem[];
  getReviewerSessionDetail(id: string, nowMs?: number): ReviewerSessionDetail | null;
}

export class InMemorySessionRepository implements SessionRepository {
  private sessions = new Map<string, AssessmentSession>();
  private eventsBySession = new Map<string, TelemetryEvent[]>();
  private mediaById = new Map<string, MediaSnapshot>();

  createSession(session: AssessmentSession): AssessmentSession {
    this.sessions.set(session.id, { ...session });
    this.eventsBySession.set(session.id, []);
    return { ...session };
  }

  getSessionById(id: string): AssessmentSession | null {
    const found = this.sessions.get(id);
    return found ? { ...found } : null;
  }

  getSessionByToken(token: string): AssessmentSession | null {
    for (const session of this.sessions.values()) {
      if (session.token === token) return { ...session };
    }
    return null;
  }

  appendEvents(events: TelemetryEvent[]): void {
    for (const event of events) {
      const list = this.eventsBySession.get(event.sessionId) ?? [];
      list.push({ ...event });
      this.eventsBySession.set(event.sessionId, list);
    }
  }

  saveMediaSnapshot(snapshot: MediaSnapshot): MediaSnapshot {
    this.mediaById.set(snapshot.id, { ...snapshot });
    return { ...snapshot };
  }

  getMediaSnapshotById(id: string): MediaSnapshot | null {
    const found = this.mediaById.get(id);
    return found ? { ...found } : null;
  }

  finalizeSession(
    id: string,
    update: Pick<
      AssessmentSession,
      | "submittedAt"
      | "submissionType"
      | "submittedCode"
      | "isLate"
      | "lateByMs"
      | "score"
      | "status"
      | "terminatedByStrikePolicy"
    >
  ): AssessmentSession | null {
    const existing = this.sessions.get(id);
    if (!existing) return null;
    const updated: AssessmentSession = { ...existing, ...update };
    this.sessions.set(id, updated);
    return { ...updated };
  }

  listReviewerSessions(nowMs: number = Date.now()): ReviewerSessionListItem[] {
    const items: ReviewerSessionListItem[] = [];
    for (const session of this.sessions.values()) {
      const events = this.getOrderedEvents(session.id);
      const status = computeSessionStatus(session, nowMs);
      const audit = aggregateAuditSummary(events, session);
      items.push({
        id: session.id,
        candidateName: session.candidateName,
        candidateEmail: session.candidateEmail,
        status,
        score: session.score,
        startedAt: session.startedAt,
        expiresAt: session.expiresAt,
        submittedAt: session.submittedAt,
        isLate: session.isLate,
        totalFlaggedEvents: audit.totalFlaggedEvents,
        highSeverityCount: audit.highSeverityCount,
        flagCount: audit.flags.length,
      });
    }
    return items.sort(
      (a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime()
    );
  }

  getReviewerSessionDetail(id: string, nowMs: number = Date.now()): ReviewerSessionDetail | null {
    const session = this.sessions.get(id);
    if (!session) return null;
    const events = this.getOrderedEvents(id);
    const status = computeSessionStatus(session, nowMs);
    const audit = aggregateAuditSummary(events, session);
    const media = [...this.mediaById.values()]
      .filter((m) => m.sessionId === id)
      .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime())
      .map(({ dataUrl: _dataUrl, ...rest }) => ({
        ...rest,
        url: `/api/reviewer/media/${rest.id}`,
      }));

    const { token: _token, ...publicSession } = { ...session, status };
    return {
      session: publicSession,
      events,
      media,
      audit,
    };
  }

  private getOrderedEvents(sessionId: string): TelemetryEvent[] {
    const list = this.eventsBySession.get(sessionId) ?? [];
    return [...list].sort((a, b) => {
      const timeDiff = new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime();
      return timeDiff !== 0 ? timeDiff : a.sequence - b.sequence;
    });
  }
}

interface SessionRow {
  id: string;
  token: string;
  candidate_name: string;
  candidate_email: string;
  consent_accepted: number;
  question_id: string;
  started_at: string;
  expires_at: string;
  submitted_at: string | null;
  submission_type: "manual" | "auto" | "strike_lock" | null;
  submitted_code: string;
  is_late: number;
  late_by_ms: number;
  score: number | null;
  status: "In-Progress" | "Submitted" | "Expired";
  reference_photo_url?: string | null;
  terminated_by_strike_policy?: number;
}

interface EventRow {
  id: string;
  session_id: string;
  type: string;
  severity?: string;
  timestamp: string;
  sequence: number;
  duration_ms?: number | null;
  evidence_url?: string | null;
  metadata_json: string;
}

interface MediaRow {
  id: string;
  session_id: string;
  kind: "reference_photo" | "webcam" | "screen";
  mime_type: string;
  data_url: string;
  timestamp: string;
}

export class SqliteSessionRepository implements SessionRepository {
  private db: DatabaseSync;

  constructor(dbPath: string = path.join(process.cwd(), "data", "proctor.db")) {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS sessions (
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
        status TEXT NOT NULL,
        reference_photo_url TEXT,
        terminated_by_strike_policy INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS telemetry_events (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        type TEXT NOT NULL,
        severity TEXT NOT NULL DEFAULT 'Low',
        timestamp TEXT NOT NULL,
        sequence INTEGER NOT NULL DEFAULT 0,
        duration_ms INTEGER,
        evidence_url TEXT,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        FOREIGN KEY (session_id) REFERENCES sessions(id)
      );

      CREATE TABLE IF NOT EXISTS media_snapshots (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        data_url TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions(id)
      );

      CREATE INDEX IF NOT EXISTS idx_events_session_time
      ON telemetry_events(session_id, timestamp, sequence);

      CREATE INDEX IF NOT EXISTS idx_media_session_time
      ON media_snapshots(session_id, timestamp);
    `);

    // Safe forward-migration for existing DBs created before Phase 2
    this.ensureColumn("sessions", "reference_photo_url", "TEXT");
    this.ensureColumn("sessions", "terminated_by_strike_policy", "INTEGER NOT NULL DEFAULT 0");
    this.ensureColumn("telemetry_events", "severity", "TEXT NOT NULL DEFAULT 'Low'");
    this.ensureColumn("telemetry_events", "duration_ms", "INTEGER");
    this.ensureColumn("telemetry_events", "evidence_url", "TEXT");
  }

  private ensureColumn(table: string, column: string, definition: string): void {
    const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === column)) {
      this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
    }
  }

  close(): void {
    this.db.close();
  }

  createSession(session: AssessmentSession): AssessmentSession {
    const stmt = this.db.prepare(`
      INSERT INTO sessions (
        id, token, candidate_name, candidate_email, consent_accepted,
        question_id, started_at, expires_at, submitted_at, submission_type,
        submitted_code, is_late, late_by_ms, score, status,
        reference_photo_url, terminated_by_strike_policy
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      session.id,
      session.token,
      session.candidateName,
      session.candidateEmail,
      session.consentAccepted ? 1 : 0,
      session.questionId,
      session.startedAt,
      session.expiresAt,
      session.submittedAt,
      session.submissionType,
      session.submittedCode,
      session.isLate ? 1 : 0,
      session.lateByMs,
      session.score,
      session.status,
      session.referencePhotoUrl ?? null,
      session.terminatedByStrikePolicy ? 1 : 0
    );
    return { ...session };
  }

  getSessionById(id: string): AssessmentSession | null {
    const row = this.db
      .prepare("SELECT * FROM sessions WHERE id = ?")
      .get(id) as SessionRow | undefined;
    return row ? this.mapSessionRow(row) : null;
  }

  getSessionByToken(token: string): AssessmentSession | null {
    const row = this.db
      .prepare("SELECT * FROM sessions WHERE token = ?")
      .get(token) as SessionRow | undefined;
    return row ? this.mapSessionRow(row) : null;
  }

  appendEvents(events: TelemetryEvent[]): void {
    if (events.length === 0) return;
    const insert = this.db.prepare(`
      INSERT INTO telemetry_events (
        id, session_id, type, severity, timestamp, sequence, duration_ms, evidence_url, metadata_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    this.db.exec("BEGIN");
    try {
      for (const ev of events) {
        insert.run(
          ev.id,
          ev.sessionId,
          ev.type,
          ev.severity,
          ev.timestamp,
          ev.sequence,
          ev.durationMs ?? null,
          ev.evidenceUrl ?? null,
          JSON.stringify(ev.metadata ?? {})
        );
      }
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  saveMediaSnapshot(snapshot: MediaSnapshot): MediaSnapshot {
    const stmt = this.db.prepare(`
      INSERT INTO media_snapshots (id, session_id, kind, mime_type, data_url, timestamp)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      snapshot.id,
      snapshot.sessionId,
      snapshot.kind,
      snapshot.mimeType,
      snapshot.dataUrl,
      snapshot.timestamp
    );
    return { ...snapshot };
  }

  getMediaSnapshotById(id: string): MediaSnapshot | null {
    const row = this.db
      .prepare("SELECT * FROM media_snapshots WHERE id = ?")
      .get(id) as MediaRow | undefined;
    if (!row) return null;
    return {
      id: row.id,
      sessionId: row.session_id,
      kind: row.kind,
      mimeType: row.mime_type,
      dataUrl: row.data_url,
      timestamp: row.timestamp,
    };
  }

  finalizeSession(
    id: string,
    update: Pick<
      AssessmentSession,
      | "submittedAt"
      | "submissionType"
      | "submittedCode"
      | "isLate"
      | "lateByMs"
      | "score"
      | "status"
      | "terminatedByStrikePolicy"
    >
  ): AssessmentSession | null {
    const stmt = this.db.prepare(`
      UPDATE sessions
      SET submitted_at = ?,
          submission_type = ?,
          submitted_code = ?,
          is_late = ?,
          late_by_ms = ?,
          score = ?,
          status = ?,
          terminated_by_strike_policy = ?
      WHERE id = ?
    `);
    const result = stmt.run(
      update.submittedAt,
      update.submissionType,
      update.submittedCode,
      update.isLate ? 1 : 0,
      update.lateByMs,
      update.score,
      update.status,
      update.terminatedByStrikePolicy ? 1 : 0,
      id
    );
    if (result.changes === 0) return null;
    return this.getSessionById(id);
  }

  listReviewerSessions(nowMs: number = Date.now()): ReviewerSessionListItem[] {
    const rows = this.db
      .prepare("SELECT * FROM sessions ORDER BY started_at DESC")
      .all() as unknown as SessionRow[];

    return rows.map((row) => {
      const session = this.mapSessionRow(row);
      const events = this.getOrderedEvents(session.id);
      const status = computeSessionStatus(session, nowMs);
      const audit = aggregateAuditSummary(events, session);
      return {
        id: session.id,
        candidateName: session.candidateName,
        candidateEmail: session.candidateEmail,
        status,
        score: session.score,
        startedAt: session.startedAt,
        expiresAt: session.expiresAt,
        submittedAt: session.submittedAt,
        isLate: session.isLate,
        totalFlaggedEvents: audit.totalFlaggedEvents,
        highSeverityCount: audit.highSeverityCount,
        flagCount: audit.flags.length,
      };
    });
  }

  getReviewerSessionDetail(id: string, nowMs: number = Date.now()): ReviewerSessionDetail | null {
    const session = this.getSessionById(id);
    if (!session) return null;
    const events = this.getOrderedEvents(id);
    const status = computeSessionStatus(session, nowMs);
    const audit = aggregateAuditSummary(events, session);
    const mediaRows = this.db
      .prepare(
        "SELECT id, session_id, kind, mime_type, timestamp FROM media_snapshots WHERE session_id = ? ORDER BY timestamp ASC"
      )
      .all(id) as unknown as Array<Omit<MediaRow, "data_url">>;

    const media = mediaRows.map((m) => ({
      id: m.id,
      sessionId: m.session_id,
      kind: m.kind,
      mimeType: m.mime_type,
      timestamp: m.timestamp,
      url: `/api/reviewer/media/${m.id}`,
    }));

    const { token: _token, ...publicSession } = { ...session, status };
    return {
      session: publicSession,
      events,
      media,
      audit,
    };
  }

  private getOrderedEvents(sessionId: string): TelemetryEvent[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM telemetry_events WHERE session_id = ? ORDER BY timestamp ASC, sequence ASC"
      )
      .all(sessionId) as unknown as EventRow[];

    return rows.map((row) =>
      safeParseStoredEvent({
        id: row.id,
        sessionId: row.session_id,
        type: row.type,
        severity: row.severity,
        timestamp: row.timestamp,
        sequence: row.sequence,
        durationMs: row.duration_ms ?? null,
        evidenceUrl: row.evidence_url ?? null,
        metadataJson: row.metadata_json,
      })
    );
  }

  private mapSessionRow(row: SessionRow): AssessmentSession {
    return {
      id: row.id,
      token: row.token,
      candidateName: row.candidate_name,
      candidateEmail: row.candidate_email,
      consentAccepted: row.consent_accepted === 1,
      questionId: row.question_id,
      startedAt: row.started_at,
      expiresAt: row.expires_at,
      submittedAt: row.submitted_at,
      submissionType: row.submission_type,
      submittedCode: row.submitted_code,
      isLate: row.is_late === 1,
      lateByMs: row.late_by_ms,
      score: row.score,
      status: row.status,
      referencePhotoUrl: row.reference_photo_url ?? null,
      terminatedByStrikePolicy: row.terminated_by_strike_policy === 1,
    };
  }
}
