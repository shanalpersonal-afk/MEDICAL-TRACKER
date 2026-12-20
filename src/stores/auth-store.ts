import { create } from "zustand";
import { persist } from "zustand/middleware";

export interface AppUser {
  id: string;
  email: string;
  name: string;
  phone?: string;
}

interface AuthState {
  user: AppUser | null;
  isAuthenticated: boolean;
  hasCompletedOnboarding: boolean;
  setUser: (user: AppUser | null) => void;
  setHasCompletedOnboarding: (value: boolean) => void;
  logout: () => void;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      user: null,
      isAuthenticated: false,
      hasCompletedOnboarding: false,
      setUser: (user) =>
        set((state) => ({
          user,
          isAuthenticated: !!user,
          // Reset onboarding flag when a different user logs in (shared device)
          hasCompletedOnboarding:
            user && state.user?.id === user.id
              ? state.hasCompletedOnboarding
              : false,
        })),
      setHasCompletedOnboarding: (value) =>
        set({ hasCompletedOnboarding: value }),
      logout: () =>
        // A new sign-in must check onboarding for that specific user.
        set({
          user: null,
          isAuthenticated: false,
          hasCompletedOnboarding: false,
        }),
    }),
    {
      name: "medifamily-auth",
    }
  )
);
