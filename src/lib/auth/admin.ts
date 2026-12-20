import type { NextRequest } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth/session";

export interface AdminUser {
  id: string;
  email: string;
}

/** Server-side gate using the verified session and configured admin emails. */
export async function requireAdmin(_request: NextRequest): Promise<
  { ok: true; user: AdminUser } |
  { ok: false; status: number; error: string }
> {
  const user = await getAuthenticatedUser();
  if (!user) return { ok: false, status: 401, error: "Unauthorized" };

  const adminEmails = process.env.ADMIN_EMAILS;
  if (!adminEmails?.trim()) {
    return { ok: false, status: 503, error: "ADMIN_EMAILS not configured on server" };
  }
  if (!isAdminEmail(user.email, adminEmails)) {
    return { ok: false, status: 403, error: "Forbidden — not an admin" };
  }
  return { ok: true, user: { id: user.id, email: user.email } };
}

export function isAdminEmail(email: string | null | undefined, adminEmailsCsv: string | undefined): boolean {
  if (!email || !adminEmailsCsv) return false;
  return adminEmailsCsv
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean)
    .includes(email.toLowerCase());
}
