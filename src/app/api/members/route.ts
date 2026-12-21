import { NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { memberAccessWhere, normalizeEmail } from "@/lib/auth/member-access";

export async function GET() {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const members = await prisma.member.findMany({
      where: memberAccessWhere(user.id, user.email),
      include: {
        member_access: {
          where: { sharedWithEmail: normalizeEmail(user.email) },
          select: { role: true },
        },
        user: { select: { name: true } },
      },
      orderBy: { created_at: "asc" },
    });
    return NextResponse.json({ userId: user.id, members: members.map(({ member_access, user: owner, ...member }) => ({
      ...member,
      accessRole: member.user_id === user.id ? "OWNER" : member_access[0].role,
      isShared: member.user_id !== user.id,
      sharedByName: member.user_id !== user.id ? owner.name : null,
    })) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("GET /api/members failed", error);
    return NextResponse.json({ error: "Couldn't load members." }, { status: 500 });
  }
}
