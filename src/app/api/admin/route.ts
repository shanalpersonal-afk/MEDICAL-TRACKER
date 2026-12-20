import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { getUserFromRequest } from "@/lib/supabase/auth-cache";

// Admin emails — set in Vercel env var (comma-separated)
function getAdminEmails(): string[] {
  const emails = process.env.ADMIN_EMAILS || "";
  return emails.split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
}

// Verify admin email against the signed-in Auth.js session.
async function verifyAdmin(request: NextRequest): Promise<{ email: string } | null> {
  const authUser = await getUserFromRequest(request);
  if (!authUser?.email) return null;

  const email = authUser.email.toLowerCase();
  const adminEmails = getAdminEmails();

  if (adminEmails.length === 0 || !adminEmails.includes(email)) {
    return null;
  }

  return { email };
}

// GET: Admin dashboard data
export async function GET(request: NextRequest) {
  try {
    const admin = await verifyAdmin(request);
    if (!admin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const section = searchParams.get("section") || "overview";

    if (section === "overview") {
      const [
        totalMembers,
        totalRecords,
        totalMedicines,
        totalReminders,
        totalFeedback,
        newFeedback,
        totalFamilies,
      ] = await Promise.all([
        prisma.member.count({ where: { is_deleted: false } }),
        prisma.healthRecord.count({ where: { is_deleted: false } }),
        prisma.medicine.count({ where: { is_deleted: false } }),
        prisma.reminder.count({ where: { is_deleted: false } }),
        prisma.feedback.count(),
        prisma.feedback.count({ where: { status: "new" } }),
        prisma.family.count(),
      ]);

      const recentFeedback = await prisma.feedback.findMany({ orderBy: { created_at: "desc" }, take: 5 });

      return NextResponse.json({
        stats: { totalMembers, totalRecords, totalMedicines, totalReminders, totalFeedback, newFeedback, totalFamilies },
        recentFeedback: recentFeedback || [],
      });
    }

    if (section === "users") {
      const members = await prisma.member.findMany({
        where: { is_deleted: false },
        select: { id: true, name: true, relation: true, gender: true, blood_group: true, user_id: true, created_at: true },
        orderBy: { created_at: "desc" },
        take: 100,
      });
      return NextResponse.json({ members: members || [] });
    }

    if (section === "feedback") {
      const status = searchParams.get("status") || undefined;
      const category = searchParams.get("category") || undefined;

      const where = { status, category };
      const [feedback, total, newCount] = await Promise.all([
        prisma.feedback.findMany({ where, orderBy: { created_at: "desc" }, take: 100 }),
        prisma.feedback.count({ where }),
        prisma.feedback.count({ where: { status: "new" } }),
      ]);

      return NextResponse.json({
        feedback: feedback || [],
        stats: { total: total || 0, new: newCount || 0 },
      });
    }

    if (section === "families") {
      // Map Prisma relations to the existing dashboard field names.
      const rows = await prisma.family.findMany({
        include: { members: { include: { user: { select: { email: true, name: true } } } } },
        orderBy: { created_at: "desc" },
      });
      const families = rows.map(({ members, ...family }) => ({
        ...family, family_members: members.map(({ user, ...membership }) => ({ ...membership, users: user })),
      }));
      return NextResponse.json({ families: families || [] });
    }

    if (section === "records") {
      const rows = await prisma.healthRecord.findMany({
        where: { is_deleted: false },
        include: { member: { select: { name: true } } },
        orderBy: { created_at: "desc" },
        take: 50,
      });
      const records = rows.map(({ member, ...record }) => ({ ...record, members: member }));
      return NextResponse.json({ records: records || [] });
    }

    if (section === "api-usage") {
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      const [totalCalls, todayCalls, successCalls, recentCalls] = await Promise.all([
        prisma.apiUsage.count(),
        prisma.apiUsage.count({ where: { created_at: { gte: today } } }),
        prisma.apiUsage.count({ where: { success: true } }),
        prisma.apiUsage.findMany({ orderBy: { created_at: "desc" }, take: 20 }),
      ]);

      const total = totalCalls || 0;
      const success = successCalls || 0;

      return NextResponse.json({
        totalCalls: total,
        todayCalls: todayCalls || 0,
        successCalls: success,
        failedCalls: total - success,
        successRate: total > 0 ? Math.round((success / total) * 100) : 0,
        avgDuration: 0,
        byFeature: [],
        recentCalls: recentCalls || [],
      });
    }

    return NextResponse.json({ error: "Invalid section" }, { status: 400 });
  } catch (err) {
    console.error("Admin GET error:", err);
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}

// PATCH: Admin actions (update feedback, etc.)
export async function PATCH(request: NextRequest) {
  try {
    const admin = await verifyAdmin(request);
    if (!admin) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const { action } = body;

    if (action === "update_feedback") {
      const { id, status, admin_note } = body;
      const updateData: Record<string, string> = {};
      if (status) updateData.status = status;
      if (admin_note !== undefined) updateData.admin_note = admin_note;

      const data = await prisma.feedback.update({ where: { id }, data: updateData });

      return NextResponse.json({ success: true, feedback: data });
    }

    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  } catch (err) {
    console.error("Admin PATCH error:", err);
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}
