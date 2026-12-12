import { NextResponse } from "next/server";
import {
  extractSessionToken,
  HttpError,
  submitAssessment,
} from "@/lib/session-service";

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    const token = extractSessionToken(request.headers, body?.sessionToken);
    const result = submitAssessment(token, body);
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    if (err instanceof HttpError) {
      return NextResponse.json(
        { error: err.message, ...(err.details ?? {}) },
        { status: err.statusCode }
      );
    }
    console.error("[POST /api/sessions/submit] Unexpected error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
