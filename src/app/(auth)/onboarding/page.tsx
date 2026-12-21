"use client";

import { useState, useEffect } from "react";
import Image from "next/image";
import { Card, CardContent } from "@/components/ui/card";
import { useAuthStore } from "@/stores/auth-store";
import { useMembers } from "@/hooks/use-members";
import { MemberForm } from "@/components/family/member-form";
import { LoadingSpinner } from "@/components/common/loading-spinner";
import type { MemberFormData } from "@/lib/utils/validators";
import { toast } from "sonner";
import { getSession } from "next-auth/react";
import { syncAll } from "@/lib/db/sync";
import { db } from "@/lib/db/dexie";
import { queueAppTour } from "@/hooks/use-app-tour";
import { Shield, Award, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { AccessibleMember } from "@/app/(app)/family/use-member-access";


// ---------------------------------------------------------------------------
// Badge unlocked animation
// ---------------------------------------------------------------------------
function BadgeUnlocked({ name, onDone }: { name: string; onDone: () => void }) {
  useEffect(() => {
    const timer = setTimeout(onDone, 2000);
    return () => clearTimeout(timer);
  }, [onDone]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 animate-in fade-in duration-200">
      <div className="bg-background rounded-2xl p-6 shadow-2xl text-center space-y-3 animate-in zoom-in-95 duration-300 max-w-[280px]">
        <div className="h-16 w-16 rounded-full bg-amber-100 dark:bg-amber-900 flex items-center justify-center mx-auto">
          <Award className="h-8 w-8 text-amber-500" />
        </div>
        <p className="text-xs font-semibold text-amber-600 uppercase tracking-wider">Badge Unlocked!</p>
        <p className="text-lg font-bold">{name}</p>
        <Sparkles className="h-5 w-5 text-amber-400 mx-auto" />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Step 1 — Health Profile (MANDATORY)
// ---------------------------------------------------------------------------
function StepProfile({
  onSubmit,
  loading,
}: {
  onSubmit: (data: MemberFormData) => void;
  loading: boolean;
}) {
  return (
    <div className="space-y-4">
      <div className="text-center space-y-1">
        <div className="h-12 w-12 rounded-full bg-primary/10 flex items-center justify-center mx-auto mb-2">
          <Shield className="h-6 w-6 text-primary" />
        </div>
        <h1 className="text-xl font-bold tracking-tight">
          Set up your health profile
        </h1>
        <p className="text-sm text-muted-foreground">
          Takes 30 seconds. You can add family, scan prescriptions, and set
          reminders right after.
        </p>
      </div>

      <MemberForm
        onSubmit={onSubmit}
        submitLabel="Continue"
        defaultRelation="self"
        hideRelation
        loading={loading}
      />
    </div>
  );
}

// Check the authenticated member list before offering to create a Self profile.
async function getExistingProfileDestination(userId: string): Promise<"/family" | "/home" | null> {
  const response = await fetch("/api/members", { cache: "no-store" });
  if (!response.ok) throw new Error("Couldn't check for an existing profile. Please try again.");
  const result: { userId: string; members: AccessibleMember[] } = await response.json();
  if (result.userId !== userId) throw new Error("Your sign-in changed. Please try again.");
  if (result.members.some((member) => member.isClaimable || member.selfUserId === userId)) {
    return "/family";
  }
  if (result.members.some((member) => member.user_id === userId && member.relation === "self" && member.accessRole === "OWNER")) {
    return "/home";
  }
  return null;
}


// ===========================================================================
// Main Onboarding Page
// ===========================================================================
export default function OnboardingPage() {
  const { user, setUser, setHasCompletedOnboarding } = useAuthStore();
  const { addMember, members } = useMembers();
  const [loading, setLoading] = useState(false);
  const [ready, setReady] = useState(false);
  const [setupError, setSetupError] = useState("");
  const [checkRevision, setCheckRevision] = useState(0);

  // Single-step onboarding: just create the self profile, then drop the
  // user on /home where soft CTAs prompt them to add family / scan / set
  // reminders when they're ready. The 4-step wizard with mandatory badge
  // popups felt like an obstacle — most users abandoned at step 3 (scan)
  // because they didn't have a prescription handy at that exact moment.
  const [showBadge, setShowBadge] = useState<string | null>(null);

  // ---- Session check + existing-member detection ----
  useEffect(() => {
    let cancelled = false;
    setReady(false);
    setSetupError("");

    const verifyAndRoute = async () => {
      // Confirm the live session before using any cached onboarding state.
      let sessionUser = useAuthStore.getState().user;
      if (navigator.onLine) {
        try {
          const session = await getSession();
          if (cancelled) return;
          const signedInUser = session?.user;
          if (!signedInUser?.id || !signedInUser.email) {
            useAuthStore.getState().logout();
            window.location.replace("/login");
            return;
          }
          sessionUser = {
            id: signedInUser.id,
            email: signedInUser.email,
            name: signedInUser.name || "",
            phone: signedInUser.phone,
          };
          setUser(sessionUser);
        } catch {
          if (!cancelled) window.location.replace("/login");
          return;
        }
      }
      if (cancelled) return;
      if (!sessionUser) {
        window.location.replace("/login");
        return;
      }
      if (useAuthStore.getState().hasCompletedOnboarding) {
        window.location.replace("/home");
        return;
      }

      // Prefer an existing claim invitation or claimed profile before local Self creation.
      let profileCheckError = "";
      if (navigator.onLine) {
        try {
          const destination = await getExistingProfileDestination(sessionUser.id);
          if (cancelled) return;
          if (destination) {
            if (destination === "/home") {
              try { await syncAll(); } catch { /* Sync failure is non-fatal. */ }
            }
            if (cancelled) return;
            setHasCompletedOnboarding(true);
            window.location.replace(destination);
            return;
          }
        } catch (error) {
          profileCheckError = error instanceof Error ? error.message : "Couldn't check for an existing profile.";
        }
      } else {
        profileCheckError = "Connect to the internet to check for an existing profile.";
      }

      // A previously created local Self profile can still be used offline.
      try {
        const { db } = await import("@/lib/db/dexie");
        const localMembers = await db.members
          .where("user_id")
          .equals(sessionUser.id)
          .toArray();
        const localSelf = localMembers.find(
          (m) => m.relation === "self" && !m.is_deleted
        );
        if (localSelf && !cancelled) {
          setHasCompletedOnboarding(true);
          window.location.replace("/home");
          return;
        }
      } catch {
        // The server check already determines whether profile creation is safe.
      }

      if (!cancelled) {
        if (profileCheckError) setSetupError(profileCheckError);
        else setReady(true);
      }
    };

    verifyAndRoute();
    return () => {
      cancelled = true;
    };
  }, [setUser, setHasCompletedOnboarding, checkRevision]);

  // ---- Single step: create self profile, then go home ----
  const handleProfileSubmit = async (data: MemberFormData) => {
    setLoading(true);
    try {
      // A claim invitation may have arrived while the onboarding form was open.
      if (!user) throw new Error("Please sign in again.");
      const destination = await getExistingProfileDestination(user.id);
      if (destination) {
        setHasCompletedOnboarding(true);
        window.location.replace(destination);
        return;
      }
      // Guard against duplicates from Google OAuth re-triggering onboarding.
      const existingSelf = members?.find((m) => m.relation === "self");
      if (!existingSelf) {
        const localMembers = await db.members
          .where("user_id")
          .equals(user.id)
          .filter((m) => m.relation === "self" && !m.is_deleted)
          .toArray();
        if (localMembers.length > 0) {
          setShowBadge("Profile Created");
          return;
        }
      }
      if (existingSelf) {
        setShowBadge("Profile Created");
        return;
      }

      await addMember({ ...data, relation: "self" });
      // Fire-and-forget sync — don't block on network
      syncAll().catch((err) =>
        console.warn("Sync after profile create failed (will retry):", err)
      );

      setShowBadge("Profile Created");
    } catch (err) {
      console.error("Onboarding error:", err);
      toast.error(
        err instanceof Error ? err.message : "Something went wrong. Please try again."
      );
    } finally {
      setLoading(false);
    }
  };

  const goHome = () => {
    setHasCompletedOnboarding(true);
    queueAppTour();
    window.location.replace("/home");
  };

  const handleBadgeDone = () => {
    setShowBadge(null);
    goHome();
  };

  // ---- Loading state ----
  if (setupError) {
    return (
      <Card>
        <CardContent className="p-6 space-y-4 text-center">
          <p role="alert" className="text-sm text-muted-foreground">{setupError}</p>
          <Button onClick={() => setCheckRevision((value) => value + 1)}>Try again</Button>
        </CardContent>
      </Card>
    );
  }

  if (!ready) {
    return (
      <div className="flex items-center justify-center min-h-[50vh]">
        <LoadingSpinner text="Setting up..." />
      </div>
    );
  }

  return (
    <>
      {/* Badge animation overlay */}
      {showBadge && <BadgeUnlocked name={showBadge} onDone={handleBadgeDone} />}

      <Card className="overflow-hidden">
        <CardContent className="p-6">
          {/* Logo */}
          <div className="flex justify-center mb-4">
            <Image
              src="/logo.png"
              alt="MediFamily"
              width={160}
              height={48}
              className="object-contain"
              priority
            />
          </div>

          <StepProfile onSubmit={handleProfileSubmit} loading={loading} />
        </CardContent>
      </Card>
    </>
  );
}
