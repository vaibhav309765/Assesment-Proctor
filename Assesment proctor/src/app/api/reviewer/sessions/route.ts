import { NextResponse } from "next/server";
import { getSessionRepository } from "@/lib/repository";

export const dynamic = "force-dynamic";

export async function GET() {
  const repo = getSessionRepository();
  const sessions = repo.listReviewerSessions();
  return NextResponse.json({ sessions }, { status: 200 });
}
