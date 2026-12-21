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
      { user_id: userId },
      { member_access: { some: { sharedWithEmail: normalizeEmail(userEmail) } } },
    ],
  };
}

// Owners retain full access. Each grant applies to a single active member.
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
      member_access: {
        where: { sharedWithEmail: normalizeEmail(userEmail) },
        select: { role: true },
      },
    },
  });
  if (!member) return null;
  return member.user_id === userId ? "OWNER" : member.member_access[0]?.role ?? null;
}

export function canWriteMember(role: MemberAccessRole | null) {
  return role === "OWNER" || role === "EDITOR";
}
