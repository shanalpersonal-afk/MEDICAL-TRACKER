import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { getUserFromRequest } from "@/lib/supabase/auth-cache";

function generateInviteCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => chars[b % chars.length]).join("");
}

const familyFields = { id: true, name: true, invite_code: true, created_by: true } as const;

// List only families the signed-in user belongs to.
export async function GET(req: NextRequest) {
  try {
    const user = await getUserFromRequest(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const memberships = await prisma.familyMember.findMany({
      where: { user_id: user.userId },
      include: {
        family: {
          select: {
            ...familyFields,
            members: { include: { user: { select: { name: true, email: true } } } },
          },
        },
      },
    });

    const families = memberships.map(({ role, family: { members, ...family } }) => ({
      ...family,
      role,
      members: members.map(({ id, user_id, role, joined_at, user }) => ({
        id, user_id, role, joined_at, name: user.name, email: user.email,
      })),
    }));
    return NextResponse.json({ families });
  } catch (err) {
    console.error("GET /api/family error:", err);
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}

// Create, join, or leave a family using the Auth.js database identity.
export async function POST(req: NextRequest) {
  try {
    const user = await getUserFromRequest(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const userId = user.userId;
    const body = await req.json();

    if (body.action === "create") {
      const { name } = body;
      if (typeof name !== "string" || name.trim().length < 2) {
        return NextResponse.json({ error: "Family name must be at least 2 characters" }, { status: 400 });
      }
      let inviteCode = generateInviteCode();
      while (await prisma.family.findUnique({ where: { invite_code: inviteCode } })) {
        inviteCode = generateInviteCode();
      }
      // Create the family and its administrator atomically.
      const family = await prisma.family.create({
        data: {
          name: name.trim(),
          invite_code: inviteCode,
          created_by: userId,
          members: { create: { user_id: userId, role: "admin" } },
        },
        select: familyFields,
      });
      return NextResponse.json({ family: { ...family, role: "admin", members: [] } });
    }

    if (body.action === "join") {
      const { invite_code } = body;
      if (!invite_code || typeof invite_code !== "string") {
        return NextResponse.json({ error: "Invite code is required" }, { status: 400 });
      }
      return await prisma.$transaction(async (tx) => {
        const family = await tx.family.findUnique({
          where: { invite_code: invite_code.toUpperCase().trim() },
          select: familyFields,
        });
        if (!family) return NextResponse.json({ error: "Invalid invite code" }, { status: 404 });
        const { count } = await tx.familyMember.createMany({
          data: { family_id: family.id, user_id: userId, role: "member" },
          skipDuplicates: true,
        });
        if (!count) return NextResponse.json({ error: "You are already a member of this family" }, { status: 400 });
        return NextResponse.json({ family: { ...family, role: "member", members: [] } });
      }, { isolationLevel: "Serializable" });
    }

    if (body.action === "leave") {
      const { family_id } = body;
      if (!family_id || typeof family_id !== "string") {
        return NextResponse.json({ error: "Family ID is required" }, { status: 400 });
      }
      // Keep membership and last-admin checks in the same transaction.
      return await prisma.$transaction(async (tx) => {
        const members = await tx.familyMember.findMany({ where: { family_id } });
        const member = members.find((m) => m.user_id === userId);
        if (!member) return NextResponse.json({ error: "Not a member" }, { status: 400 });
        if (member.role === "admin" && members.length > 1 &&
            !members.some((m) => m.role === "admin" && m.user_id !== userId)) {
          return NextResponse.json({ error: "Transfer admin role to another member before leaving" }, { status: 400 });
        }
        await tx.familyMember.delete({ where: { id: member.id } });
        if (members.length === 1) await tx.family.delete({ where: { id: family_id } });
        return NextResponse.json({ success: true });
      }, { isolationLevel: "Serializable" });
    }
    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  } catch (err) {
    console.error("POST /api/family error:", err);
    return NextResponse.json({ error: "Server error" }, { status: 500 });
  }
}
