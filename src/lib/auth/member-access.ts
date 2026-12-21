import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";

export type MemberAccessRole = "OWNER" | "EDITOR" | "VIEWER";

export function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

// Use the verified email from the server session for all shared profile lookups.
export function memberAccessWhere(userId: string, userEmail: string): Prisma.MemberWhereInput {
  return {
    is_deleted: false,
    OR: [
      { user_id: userId, selfUserId: null },
      { selfUserId: userId },
      { member_access: { some: { sharedWithEmail: normalizeEmail(userEmail) } } },
    ],
  };
}

// The claimant owns their profile. Before a claim, the creator is the owner.
export function resolveMemberAccessRole(
  userId: string,
  member: { user_id: string; selfUserId: string | null; member_access: { role: MemberAccessRole }[] },
): MemberAccessRole | null {
  if ((member.selfUserId ?? member.user_id) === userId) return "OWNER";
  return member.member_access[0]?.role ?? null;
}

// Each grant applies to a single active member.
export async function getMemberAccessRole(
  userId: string,
  userEmail: string,
  memberId: string,
  database: Prisma.TransactionClient = prisma,
): Promise<MemberAccessRole | null> {
  const member = await database.member.findFirst({
    where: { id: memberId, ...memberAccessWhere(userId, userEmail) },
    select: {
      user_id: true,
      selfUserId: true,
      member_access: {
        where: { sharedWithEmail: normalizeEmail(userEmail) },
        select: { role: true },
      },
    },
  });
  return member ? resolveMemberAccessRole(userId, member) : null;
}

export function canWriteMember(role: MemberAccessRole | null) {
  return role === "OWNER" || role === "EDITOR";
}
