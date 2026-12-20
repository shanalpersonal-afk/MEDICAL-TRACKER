import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { consumeOtp } from "@/lib/care-share-otp";

/**
 * Verify the family-side OTP. On success, returns the resident's
 * read-only view payload (profile + active meds + last 30 days of dose
 * logs + recent incidents) so the family page can render without a
 * second round-trip.
 *
 * Side effects:
 *  - Updates last_accessed_at on the share row (audit trail).
 *  - Marks the OTP as consumed (single-use; another OTP must be
 *    requested for re-access).
 *
 * Body: { phone: string, otp: string }
 */
export async function POST(
  request: NextRequest,
  ctx: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await ctx.params;
    const body = await request.json().catch(() => ({}));
    const phone = String(body.phone || "").replace(/\D/g, "");
    const otp = String(body.otp || "").replace(/\D/g, "");

    if (!/^[6-9]\d{9}$/.test(phone) || !/^\d{6}$/.test(otp)) {
      return NextResponse.json({ error: "Invalid input" }, { status: 400 });
    }

    const ok = await consumeOtp(token, otp);
    if (!ok) {
      return NextResponse.json(
        { error: "Wrong or expired code" },
        { status: 401 }
      );
    }

    // Fetch share + resident
    // Resolve the token only for an active resident share.
    const share = await prisma.careHomeShare.findFirst({
      where: { token, is_deleted: false, member: { is_deleted: false } },
      select: { id: true, member_id: true, authorized_phone: true, revoked_at: true, expires_at: true },
    });

    if (
      !share ||
      share.revoked_at ||
      share.authorized_phone !== phone ||
      (share.expires_at && new Date(share.expires_at) < new Date())
    ) {
      return NextResponse.json({ error: "Link unavailable" }, { status: 403 });
    }

    const memberId = share.member_id;
    const member = await prisma.member.findFirst({
      where: { id: memberId, is_deleted: false },
      select: {
        id: true, name: true, room_no: true, date_of_birth: true, blood_group: true,
        chronic_conditions: true, allergies: true, admission_date: true,
      },
    });
    if (!member) {
      return NextResponse.json({ error: "Resident not found" }, { status: 404 });
    }

    // Load only the authorized resident's active medicines and recent history.
    const medicines = await prisma.medicine.findMany({
      where: { member_id: memberId, is_active: true, is_deleted: false },
      select: { id: true, name: true, dosage: true, frequency: true, before_food: true, is_active: true },
    });
    const thirtyDaysAgo = new Date(Date.now() - 30 * 86400_000);
    const rawLogs = await prisma.reminderLog.findMany({
      where: { reminder: { member_id: memberId, is_deleted: false }, created_at: { gte: thirtyDaysAgo } },
      select: {
        id: true, reminder_id: true, scheduled_at: true, status: true, acted_at: true, created_at: true,
        reminder: { select: { medicine_name: true } },
      },
      orderBy: { created_at: "desc" },
      take: 200,
    });
    const logs = rawLogs.map(({ reminder, ...log }) => ({
      ...log, medicine_name: reminder.medicine_name || "Medicine",
    }));
    const incidents = await prisma.incident.findMany({
      where: { member_id: memberId, is_deleted: false },
      select: { id: true, type: true, occurred_at: true, notes: true, action_taken: true },
      orderBy: { occurred_at: "desc" },
      take: 20,
    });

    // Update the audit timestamp on the verified share.
    await prisma.careHomeShare.update({
      where: { id: share.id }, data: { last_accessed_at: new Date() },
    });

    return NextResponse.json({
      resident: member,
      medicines: medicines || [],
      logs,
      incidents: incidents || [],
    });
  } catch (err) {
    console.error("OTP verify error:", err);
    return NextResponse.json({ error: "Verification failed" }, { status: 500 });
  }
}
