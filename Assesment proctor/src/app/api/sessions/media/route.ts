import { NextResponse } from "next/server";
import {
  extractSessionToken,
  HttpError,
  recordMediaSnapshot,
} from "@/lib/session-service";

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    const token = extractSessionToken(request.headers, body?.sessionToken);
    const result = recordMediaSnapshot(token, body);
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    if (err instanceof HttpError) {
      return NextResponse.json(
        { error: err.message, ...(err.details ?? {}) },
        { status: err.statusCode }
      );
    }
    console.error("[POST /api/sessions/media] Unexpected error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
