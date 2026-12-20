import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { requireAdmin } from "@/lib/auth/admin";
import { getUserFromRequest } from "@/lib/supabase/auth-cache";
import { feedbackSchema, feedbackPatchSchema } from "@/lib/utils/validators";

// POST: Submit feedback
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();

    const parsed = feedbackSchema.safeParse(body);
    if (!parsed.success) {
      const firstError = parsed.error.issues[0]?.message || "Invalid input";
      return NextResponse.json({ error: firstError }, { status: 400 });
    }

    const { user_email, user_name, category, rating, message, page, device } = parsed.data;
    const user = await getUserFromRequest(request);

    const row = {
      user_id: user?.userId ?? null,
      user_email: user?.email ?? (user_email || null),
      user_name: user_name || null,
      category,
      rating: rating || null,
      message: message.trim(),
      page: page || null,
      device: device || null,
      status: "new",
    };

    const data = await prisma.feedback.create({ data: row, select: { id: true } });

    return NextResponse.json({ id: data.id, success: true });
  } catch (err) {
    console.error("Feedback POST error:", err);
    return NextResponse.json({ error: "Failed to submit feedback" }, { status: 500 });
  }
}

// GET: Admin — list all feedback
export async function GET(request: NextRequest) {
  try {
    const adminResult = await requireAdmin(request);
    if (!adminResult.ok) {
      return NextResponse.json({ error: adminResult.error }, { status: adminResult.status });
    }

    const { searchParams } = new URL(request.url);
    const status = searchParams.get("status") || undefined;
    const category = searchParams.get("category") || undefined;

    // Filter feedback and count the full inbox for the admin dashboard.
    const [feedback, total, newCount] = await Promise.all([
      prisma.feedback.findMany({ where: { status, category }, orderBy: { created_at: "desc" }, take: 100 }),
      prisma.feedback.count(),
      prisma.feedback.count({ where: { status: "new" } }),
    ]);

    return NextResponse.json({
      feedback,
      stats: { total: total || 0, new: newCount || 0 },
    });
  } catch (err) {
    console.error("Feedback GET error:", err);
    return NextResponse.json({ error: "Failed to fetch feedback" }, { status: 500 });
  }
}

// PATCH: Admin — update feedback status/note
export async function PATCH(request: NextRequest) {
  try {
    const adminResult = await requireAdmin(request);
    if (!adminResult.ok) {
      return NextResponse.json({ error: adminResult.error }, { status: adminResult.status });
    }

    const body = await request.json();

    const parsed = feedbackPatchSchema.safeParse(body);
    if (!parsed.success) {
      const firstError = parsed.error.issues[0]?.message || "Invalid input";
      return NextResponse.json({ error: firstError }, { status: 400 });
    }

    const { id, status, admin_note } = parsed.data;

    const updateData: Record<string, string> = {};
    if (status) updateData.status = status;
    if (admin_note !== undefined) updateData.admin_note = admin_note;

    if (Object.keys(updateData).length === 0) {
      return NextResponse.json({ error: "Nothing to update" }, { status: 400 });
    }

    const data = await prisma.feedback.update({ where: { id }, data: updateData });

    return NextResponse.json({ success: true, feedback: data });
  } catch (err) {
    console.error("Feedback PATCH error:", err);
    return NextResponse.json({ error: "Failed to update feedback" }, { status: 500 });
  }
}
