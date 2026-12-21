import { NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { memberAccessWhere, normalizeEmail, resolveMemberAccessRole } from "@/lib/auth/member-access";

export async function GET() {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const members = await prisma.member.findMany({
      where: memberAccessWhere(user.id, user.email),
      include: {
        member_access: {
          where: { sharedWithEmail: normalizeEmail(user.email) },
          select: { role: true, isClaimable: true },
        },
        user: { select: { name: true } },
      },
      orderBy: { created_at: "asc" },
    });
    const hasClaimedProfile = members.some((member) => member.selfUserId === user.id);
    return NextResponse.json({
      userId: user.id,
      members: members.map(({ member_access, user: owner, ...member }) => {
        const accessRole = resolveMemberAccessRole(user.id, { ...member, member_access });
        const isShared = accessRole !== "OWNER";
        return {
          ...member,
          accessRole,
          isShared,
          sharedByName: isShared ? owner.name : null,
          isClaimable: !hasClaimedProfile && isShared && member.selfUserId === null && member_access[0]?.isClaimable === true,
        };
      }),
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("GET /api/members failed", error);
    return NextResponse.json({ error: "Couldn't load members." }, { status: 500 });
  }
}
