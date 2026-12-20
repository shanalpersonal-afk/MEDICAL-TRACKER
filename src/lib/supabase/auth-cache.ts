import type { NextRequest } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth/session";

// Keep the shared API helper's interface while authenticating through Auth.js.
export async function getUserFromRequest(
  _request: NextRequest
): Promise<{ userId: string; email: string } | null> {
  const user = await getAuthenticatedUser();
  return user ? { userId: user.id, email: user.email } : null;
}
