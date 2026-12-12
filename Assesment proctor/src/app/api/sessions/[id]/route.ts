import { NextResponse } from "next/server";
import {
  extractSessionToken,
  getActiveSessionState,
  HttpError,
} from "@/lib/session-service";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const token = extractSessionToken(request.headers);
    const result = getActiveSessionState(id, token);
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    if (err instanceof HttpError) {
      return NextResponse.json(
        { error: err.message, ...(err.details ?? {}) },
        { status: err.statusCode }
      );
    }
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
