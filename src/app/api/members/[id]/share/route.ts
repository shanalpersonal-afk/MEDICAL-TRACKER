import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { getMemberAccessRole, normalizeEmail } from "@/lib/auth/member-access";
import { Prisma } from "@prisma/client";

const emailSchema = z.string().transform(normalizeEmail).pipe(z.string().email().endsWith("@gmail.com"));
const grantSchema = z.object({
  sharedWithEmail: emailSchema,
  role: z.enum(["VIEWER", "EDITOR"]),
  isClaimable: z.boolean().optional(),
});
const revokeSchema = z.object({ sharedWithEmail: emailSchema });
type Context = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, { params }: Context) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const { id } = await params;
    const member = await prisma.member.findFirst({
      where: { id, is_deleted: false, OR: [{ selfUserId: user.id }, { selfUserId: null, user_id: user.id }] },
      select: {
        selfUserId: true,
        member_access: {
          where: { sharedWithEmail: { not: normalizeEmail(user.email) } },
          orderBy: { createdAt: "asc" },
        },
      },
    });
    if (!member) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    return NextResponse.json({ shares: member.member_access, canClaim: member.selfUserId === null }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("Couldn't load profile sharing", error);
    return NextResponse.json({ error: "Couldn't load sharing settings." }, { status: 500 });
  }
}

export async function POST(request: NextRequest, { params }: Context) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const { id } = await params;
    const parsed = grantSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Enter a valid Gmail address and role." }, { status: 400 });
    const { sharedWithEmail, role, isClaimable } = parsed.data;

    return await prisma.$transaction(async (tx) => {
      if (await getMemberAccessRole(user.id, user.email, id, tx) !== "OWNER") {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      if (sharedWithEmail === normalizeEmail(user.email)) {
        return NextResponse.json({ error: "You already own this profile." }, { status: 400 });
      }
      const member = await tx.member.findUniqueOrThrow({ where: { id }, select: { selfUserId: true } });
      if (isClaimable && member.selfUserId !== null) {
        return NextResponse.json({ error: "This profile has already been claimed." }, { status: 409 });
      }
      const share = await tx.memberAccess.upsert({
        where: { memberId_sharedWithEmail: { memberId: id, sharedWithEmail } },
        create: { memberId: id, sharedWithEmail, role, isClaimable: isClaimable ?? false, grantedByUserId: user.id },
        update: { role, ...(isClaimable !== undefined ? { isClaimable } : {}) },
      });
      return NextResponse.json({ share });
    }, { isolationLevel: "Serializable" });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") {
      return NextResponse.json({ error: "Sharing settings changed. Refresh and try again." }, { status: 409 });
    }
    console.error("Couldn't grant profile access", error);
    return NextResponse.json({ error: "Couldn't share profile." }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, { params }: Context) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const { id } = await params;
    const parsed = revokeSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Enter a valid Gmail address." }, { status: 400 });

    return await prisma.$transaction(async (tx) => {
      if (await getMemberAccessRole(user.id, user.email, id, tx) !== "OWNER") {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      await tx.memberAccess.deleteMany({ where: { memberId: id, sharedWithEmail: parsed.data.sharedWithEmail } });
      return NextResponse.json({ success: true });
    }, { isolationLevel: "Serializable" });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") {
      return NextResponse.json({ error: "Sharing settings changed. Refresh and try again." }, { status: 409 });
    }
    console.error("Couldn't revoke profile access", error);
    return NextResponse.json({ error: "Couldn't revoke access." }, { status: 500 });
  }
}
