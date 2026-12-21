import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { getUserFromRequest } from "@/lib/supabase/auth-cache";
import { getMemberAccessRole } from "@/lib/auth/member-access";
import { extractionMetaSchema } from "../extraction-meta";

// Timeline uses the same member access check for audit metadata and original files.
export async function GET(request: NextRequest) {
  const user = await getUserFromRequest(request);
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const memberId = request.nextUrl.searchParams.get("memberId");
  if (!memberId) return NextResponse.json({ error: "Invalid member id" }, { status: 400 });
  const role = await getMemberAccessRole(user.userId, user.email, memberId);
  if (role !== "OWNER" && role !== "EDITOR" && role !== "VIEWER") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const records = await prisma.healthRecord.findMany({
    where: { member_id: memberId, is_deleted: false },
    select: { id: true, extractionMeta: true, fileKey: true },
  });
  return NextResponse.json(records.flatMap(({ id, extractionMeta, fileKey }) => {
    const parsed = extractionMetaSchema.safeParse(extractionMeta);
    return parsed.success ? [{ id, extractionMeta: parsed.data, fileKey }] : [];
  }));
}
