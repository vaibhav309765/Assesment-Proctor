import { NextResponse } from "next/server";
import {
  getQuestionBank,
  resetQuestionBank,
  saveQuestionBank,
  validateAndNormalizeQuestionSet,
} from "@/lib/question-store";

export async function GET() {
  const bank = getQuestionBank();
  return NextResponse.json(bank, { status: 200 });
}

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    if (body === null) {
      return NextResponse.json(
        { error: "Invalid JSON payload." },
        { status: 400 }
      );
    }

    const validation = validateAndNormalizeQuestionSet(body);
    if (!validation.ok) {
      return NextResponse.json({ error: validation.error }, { status: 400 });
    }

    saveQuestionBank(validation.questions);

    return NextResponse.json(
      {
        questions: validation.questions,
        source: "uploaded" as const,
        count: validation.questions.length,
      },
      { status: 201 }
    );
  } catch (err) {
    console.error("[POST /api/questions] Unexpected error:", err);
    return NextResponse.json(
      { error: "Failed to save question set." },
      { status: 500 }
    );
  }
}

export async function DELETE() {
  try {
    resetQuestionBank();
    const bank = getQuestionBank();
    return NextResponse.json(bank, { status: 200 });
  } catch (err) {
    console.error("[DELETE /api/questions] Unexpected error:", err);
    return NextResponse.json(
      { error: "Failed to reset question set." },
      { status: 500 }
    );
  }
}
