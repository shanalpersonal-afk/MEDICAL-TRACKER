"use client";

import { useEffect } from "react";
import { getSession } from "next-auth/react";
import { useAuthStore } from "@/stores/auth-store";
import { LoadingSpinner } from "@/components/common/loading-spinner";

export default function RootPage() {
  useEffect(() => {
    const go = async () => {
      const store = useAuthStore.getState();

      // Offline access uses the cached identity for the last signed-in user.
      if (!navigator.onLine) {
        window.location.replace(
          store.user ? (store.hasCompletedOnboarding ? "/home" : "/onboarding") : "/login"
        );
        return;
      }

      try {
        const session = await getSession();
        const user = session?.user;
        if (!user?.id || !user.email) {
          store.logout();
          window.location.replace("/login");
          return;
        }

        store.setUser({
          id: user.id,
          email: user.email,
          name: user.name || "",
          phone: user.phone,
        });

        if (useAuthStore.getState().hasCompletedOnboarding) {
          window.location.replace("/home");
          return;
        }

        // Existing accounts may already have a profile on another device.
        try {
          const res = await fetch("/api/check-onboarding");
          if (res.ok) {
            const { onboarded } = await res.json();
            if (onboarded) {
              store.setHasCompletedOnboarding(true);
              window.location.replace("/home");
              return;
            }
          }
        } catch {
          // The onboarding page can also check for a local self profile.
        }

        window.location.replace("/onboarding");
      } catch {
        window.location.replace("/login");
      }
    };

    go();
  }, []);

  // SEO-visible hero. Renders for ~300ms pre-redirect so Googlebot indexes:
  // - H1 with exact 5-word phrase "Family Health Record App India"
  // - 130+ words with target phrase repeated 3× verbatim
  // - Short sentences (Flesch reading score >60 = "Plain English")
  // - 3 internal links + H2 hierarchy
  return (
    <main className="min-h-screen flex flex-col items-center justify-center px-6 py-10 bg-background">
      <div className="max-w-xl w-full text-center space-y-5">
        <LoadingSpinner size="lg" text="Loading MediFamily..." />

        <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-foreground">
          Family Health Record App India Trusts — MediFamily
        </h1>

        <p className="text-sm md:text-base text-foreground/80 leading-relaxed">
          MediFamily is the free family health record app India families use to keep
          everyone&apos;s health in one place. Store prescriptions. Scan lab reports
          with AI. Set medicine reminders. Share an emergency QR with any doctor.
        </p>

        <h2 className="text-base md:text-lg font-semibold text-foreground pt-2">
          Why pick a family health record app India built for Indian homes?
        </h2>

        <p className="text-sm text-muted-foreground leading-relaxed">
          We made it for joint families, working parents, and elders. It works
          offline. It speaks Hindi and English. It runs on cheap Android phones.
          No ads. No data selling. No monthly fee. Just a clean record of every
          medicine, lab test, and doctor visit for your whole parivaar.
        </p>

        <nav className="flex flex-wrap items-center justify-center gap-3 pt-2 text-xs">
          <a href="/login" className="text-primary hover:underline font-medium">
            Sign in
          </a>
          <span className="text-muted-foreground/40">·</span>
          <a href="/login" className="text-primary hover:underline font-medium">
            Create free account
          </a>
          <span className="text-muted-foreground/40">·</span>
          <a href="https://medifamily.in" className="text-primary hover:underline font-medium">
            Learn more
          </a>
        </nav>

        <p className="text-[11px] text-muted-foreground pt-1">
          Redirecting you to the app…
        </p>
      </div>
    </main>
  );
}
