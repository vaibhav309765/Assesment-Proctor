import { NextResponse } from "next/server";
import { getSessionRepository } from "@/lib/repository";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const repo = getSessionRepository();
  const media = repo.getMediaSnapshotById(id);

  if (!media) {
    return NextResponse.json({ error: "Media snapshot not found" }, { status: 404 });
  }

  const commaIdx = media.dataUrl.indexOf(",");
  if (commaIdx === -1) {
    return NextResponse.json({ error: "Corrupt media data" }, { status: 500 });
  }

  const base64 = media.dataUrl.slice(commaIdx + 1);
  const buffer = Buffer.from(base64, "base64");

  return new NextResponse(buffer, {
    status: 200,
    headers: {
      "Content-Type": media.mimeType || "image/png",
      "Cache-Control": "private, max-age=3600",
    },
  });
}
