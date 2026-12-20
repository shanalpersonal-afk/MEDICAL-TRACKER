"use client";

import { useEffect } from "react";
import { signOut as authSignOut, useSession } from "next-auth/react";
import { useAuthStore } from "@/stores/auth-store";

export function useAuth() {
  const { data: session, status } = useSession();
  const { user, isAuthenticated, setUser, logout } = useAuthStore();

  // Keep existing feature hooks supplied with the database user ID.
  useEffect(() => {
    if (status === "authenticated" && session.user.id && session.user.email) {
      setUser({
        id: session.user.id,
        email: session.user.email,
        name: session.user.name || "",
        phone: session.user.phone,
      });
    } else if (status === "unauthenticated" && navigator.onLine) {
      logout();
    }
  }, [session, status, setUser, logout]);

  // Clear the server session and the locally cached identity together.
  const signOut = async () => {
    await authSignOut({ redirect: false });
    logout();
  };

  return { user, isAuthenticated, signOut, session, status };
}
