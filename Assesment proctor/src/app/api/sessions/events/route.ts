import { NextResponse } from "next/server";
import {
  extractSessionToken,
  HttpError,
  recordTelemetryEvents,
} from "@/lib/session-service";

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    const token = extractSessionToken(request.headers, body?.sessionToken);
    const result = recordTelemetryEvents(token, body);
    return NextResponse.json(result, { status: 202 });
  } catch (err) {
    if (err instanceof HttpError) {
      return NextResponse.json(
        { error: err.message, ...(err.details ?? {}) },
        { status: err.statusCode }
      );
    }
    console.error("[POST /api/sessions/events] Unexpected error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
