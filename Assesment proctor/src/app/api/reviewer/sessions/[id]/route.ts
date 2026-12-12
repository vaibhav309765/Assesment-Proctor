import { NextResponse } from "next/server";
import { getSessionRepository } from "@/lib/repository";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const repo = getSessionRepository();
  const detail = repo.getReviewerSessionDetail(id);

  if (!detail) {
    return NextResponse.json({ error: "Session not found" }, { status: 404 });
  }

  return NextResponse.json(detail, { status: 200 });
}
