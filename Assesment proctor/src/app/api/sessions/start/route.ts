import { NextResponse } from "next/server";
import { HttpError, startSession } from "@/lib/session-service";

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    const result = startSession(body);
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    if (err instanceof HttpError) {
      return NextResponse.json(
        { error: err.message, ...(err.details ?? {}) },
        { status: err.statusCode }
      );
    }
    console.error("[POST /api/sessions/start] Unexpected error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
