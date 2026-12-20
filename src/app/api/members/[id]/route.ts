import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { getUserFromRequest } from "@/lib/supabase/auth-cache";

// Delete an owned member and all dependent rows in one transaction.
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getUserFromRequest(request);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const { id } = await params;
    if (!id || typeof id !== "string") {
      return NextResponse.json({ error: "Invalid member id" }, { status: 400 });
    }

    return await prisma.$transaction(async (tx) => {
      const member = await tx.member.findUnique({ where: { id }, select: { user_id: true } });
      if (!member) return NextResponse.json({ success: true });
      if (member.user_id !== user.userId) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }

      // Remove children before their parent rows to respect foreign keys.
      const where = { member_id: id };
      await tx.reminderLog.deleteMany({ where: { reminder: where } });
      await tx.shareAccessLog.deleteMany({ where: { share_link: where } });
      await tx.medicine.deleteMany({ where });
      await tx.reminder.deleteMany({ where });
      await tx.shareLink.deleteMany({ where });
      await tx.healthMetric.deleteMany({ where });
      await tx.incident.deleteMany({ where });
      await tx.careHomeShare.deleteMany({ where });
      await tx.healthRecord.deleteMany({ where });
      await tx.member.delete({ where: { id, user_id: user.userId } });
      return NextResponse.json({ success: true });
    }, { isolationLevel: "Serializable" });
  } catch (err) {
    console.error("[member/delete] unexpected:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Server error" },
      { status: 500 }
    );
  }
}
