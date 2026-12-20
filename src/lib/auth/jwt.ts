import { getAuthenticatedUser } from "@/lib/auth/session";

export interface JWTPayload {
  userId: string;
  email: string;
}

// Existing server callers can keep using the same identity lookup.
export async function getAuthUser(): Promise<JWTPayload | null> {
  const user = await getAuthenticatedUser();
  return user ? { userId: user.id, email: user.email } : null;
}
