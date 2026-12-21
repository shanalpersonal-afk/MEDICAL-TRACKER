import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { normalizeEmail } from "@/lib/auth/member-access";

export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const { id } = await params;
    const email = normalizeEmail(user.email);

    // Validate the claim invitation and transfer the existing profile atomically.
    return await prisma.$transaction(async (tx) => {
      const member = await tx.member.findUnique({
        where: { id, is_deleted: false },
        select: {
          user_id: true,
          selfUserId: true,
          user: { select: { email: true } },
          member_access: {
            where: { sharedWithEmail: email },
            select: { isClaimable: true },
          },
        },
      });
      const invitation = member?.member_access[0];
      if (!member || !invitation) {
        return NextResponse.json({ error: "You don't have an invitation to claim this profile." }, { status: 403 });
      }
      if (member.selfUserId !== null) {
        return NextResponse.json({ error: "This profile has already been claimed." }, { status: 409 });
      }
      if (!invitation.isClaimable || member.user_id === user.id) {
        return NextResponse.json({ error: "You don't have an invitation to claim this profile." }, { status: 403 });
      }
      const existingProfile = await tx.member.findUnique({
        where: { selfUserId: user.id },
        select: { id: true },
      });
      if (existingProfile) {
        return NextResponse.json({ error: "You have already claimed your profile." }, { status: 409 });
      }

      // Keep the member ID and its health history. The claimant becomes the owner
      // and the original creator keeps Co-Manager access through a Gmail grant.
      const updated = await tx.member.updateMany({
        where: { id, is_deleted: false, selfUserId: null, user_id: member.user_id },
        data: { selfUserId: user.id, user_id: user.id, relation: "self" },
      });
      if (updated.count !== 1) {
        return NextResponse.json({ error: "This profile has already been claimed." }, { status: 409 });
      }

      const creatorEmail = normalizeEmail(member.user.email);
      await tx.memberAccess.upsert({
        where: { memberId_sharedWithEmail: { memberId: id, sharedWithEmail: creatorEmail } },
        create: { memberId: id, sharedWithEmail: creatorEmail, grantedByUserId: user.id, role: "EDITOR" },
        update: { role: "EDITOR", isClaimable: false },
      });

      // Consume the invitation and close any other invitations for this profile.
      await tx.memberAccess.updateMany({
        where: { memberId: id, isClaimable: true },
        data: { isClaimable: false },
      });
      return NextResponse.json({ success: true, memberId: id });
    }, { isolationLevel: "Serializable" });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return NextResponse.json({ error: "You have already claimed a profile." }, { status: 409 });
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") {
      return NextResponse.json({ error: "Profile access changed. Refresh and try again." }, { status: 409 });
    }
    console.error("Couldn't claim profile", error);
    return NextResponse.json({ error: "Couldn't claim profile." }, { status: 500 });
  }
}
