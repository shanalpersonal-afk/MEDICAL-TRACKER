import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { getUserFromRequest } from "@/lib/supabase/auth-cache";

export async function GET(request: NextRequest) {
  try {
    const authUser = await getUserFromRequest(request);
    const userId = authUser?.userId ?? null;

    if (!userId) {
      return NextResponse.json({ onboarded: false });
    }

    // Find the signed-in user's active personal member profile.
    const selfMember = await prisma.member.findFirst({
      where: { user_id: userId, relation: "self", is_deleted: false },
      select: { id: true, name: true },
    });

    return NextResponse.json({
      onboarded: !!selfMember,
      memberName: selfMember?.name || null,
    });
  } catch {
    return NextResponse.json({ onboarded: false });
  }
}
