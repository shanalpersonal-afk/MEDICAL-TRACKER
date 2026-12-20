import { auth } from "@/lib/auth/config";

// Resolve identity from the Auth.js session cookie on the server.
export async function getAuthenticatedUser() {
  const session = await auth();
  const user = session?.user;
  if (!user?.id || !user.email) return null;

  return {
    id: user.id,
    email: user.email,
    name: user.name || "",
    phone: user.phone || null,
  };
}
