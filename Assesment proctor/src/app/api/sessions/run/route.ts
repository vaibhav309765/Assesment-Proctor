import { NextResponse } from "next/server";
import { SupportedLanguage } from "@/lib/assessment-prompt";
import { evaluateCodeWithTests } from "@/lib/code-evaluator";
import { getQuestionById } from "@/lib/question-store";
import { extractSessionToken, HttpError } from "@/lib/session-service";
import { getSessionRepository } from "@/lib/repository";

const VALID_LANGUAGES = new Set<SupportedLanguage>([
  "javascript",
  "typescript",
  "python",
  "java",
  "cpp",
]);

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    const token = extractSessionToken(request.headers, body?.sessionToken);
    if (!token) {
      throw new HttpError(401, "Missing session token.");
    }

    const repo = getSessionRepository();
    const session = repo.getSessionByToken(token);
    if (!session) {
      throw new HttpError(401, "Invalid session token.");
    }

    const code = typeof body?.code === "string" ? body.code : "";
    const lang: SupportedLanguage = VALID_LANGUAGES.has(body?.language)
      ? body.language
      : "javascript";

    const question = getQuestionById(session.questionId);
    const evaluation = evaluateCodeWithTests(code, lang, question);
    return NextResponse.json(evaluation, { status: 200 });
  } catch (err) {
    if (err instanceof HttpError) {
      return NextResponse.json(
        { error: err.message, ...(err.details ?? {}) },
        { status: err.statusCode }
      );
    }
    console.error("[POST /api/sessions/run] Unexpected error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
