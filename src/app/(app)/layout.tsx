"use client";

import { useEffect, useState, Component, type ReactNode } from "react";
import { useAuth } from "@/hooks/use-auth";
import { useNotificationChecker } from "@/hooks/use-notification-checker";
import { useSync } from "@/hooks/use-sync";
import { BottomNav } from "@/components/layout/bottom-nav";
import { OfflineIndicator } from "@/components/layout/offline-indicator";
import { PinLockScreen } from "@/components/layout/pin-lock-screen";
import { LoadingSpinner } from "@/components/common/loading-spinner";
import { AppTour } from "@/components/tour/app-tour";
import { APP_TOUR_STEPS, useAppTour } from "@/hooks/use-app-tour";
import { SessionProvider } from "next-auth/react";
import { toast } from "sonner";

class ErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; error: Error | null }
> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex flex-col items-center justify-center p-6 text-center">
          <div className="h-16 w-16 rounded-full bg-red-100 flex items-center justify-center mb-4">
            <span className="text-2xl">!</span>
          </div>
          <h2 className="text-lg font-bold mb-2">Something went wrong</h2>
          <p className="text-sm text-muted-foreground mb-4">
            {this.state.error?.message || "An unexpected error occurred"}
          </p>
          <button
            onClick={() => {
              this.setState({ hasError: false, error: null });
              window.location.href = "/home";
            }}
            className="px-6 py-2 bg-primary text-primary-foreground rounded-lg text-sm font-medium"
          >
            Go to Home
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <SessionProvider refetchWhenOffline={false}>
      <ProtectedAppLayout>{children}</ProtectedAppLayout>
    </SessionProvider>
  );
}

function ProtectedAppLayout({ children }: { children: ReactNode }) {
  const { session, status, user } = useAuth();
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    const updateOnlineStatus = () => setOffline(!navigator.onLine);
    updateOnlineStatus();
    window.addEventListener("online", updateOnlineStatus);
    window.addEventListener("offline", updateOnlineStatus);
    return () => {
      window.removeEventListener("online", updateOnlineStatus);
      window.removeEventListener("offline", updateOnlineStatus);
    };
  }, []);

  // Trust cached identity only while offline. Online, wait for Auth.js and
  // the local store to agree before mounting any user-specific features.
  const sessionUserId = session?.user?.email ? session.user.id : undefined;
  const authenticated = status === "authenticated" && !!sessionUserId;
  const canUseOfflineCache = offline && !!user?.id && !authenticated;
  const ready = canUseOfflineCache || (authenticated && user?.id === sessionUserId);

  useEffect(() => {
    if (!offline && status !== "loading" && !authenticated && navigator.onLine) {
      window.location.replace("/login");
    }
  }, [offline, status, authenticated]);

  if (!ready || !user) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <LoadingSpinner size="lg" />
      </div>
    );
  }

  return <AuthenticatedApp key={user.id} userId={user.id}>{children}</AuthenticatedApp>;
}

function AuthenticatedApp({ children, userId }: { children: ReactNode; userId: string }) {
  useNotificationChecker();
  useSync();

  useEffect(() => {
    // Preserve the existing browser storage and local data migrations.
    navigator.storage?.persist?.().catch(() => {});
    import("@/lib/db/migrate-from-medilog").then(({ migrateFromMediLog }) => {
      migrateFromMediLog()
        .catch((err) => console.error("Migration failed:", err))
        .then(() =>
          import("@/lib/db/fix-emergency-contact").then(({ fixEmergencyContactFields }) =>
            fixEmergencyContactFields()
          )
        );
    });

    import("@/lib/db/dedupe-self").then(({ dedupeSelfMembers }) =>
      dedupeSelfMembers(userId).catch((err) =>
        console.warn("dedupeSelfMembers failed:", err)
      )
    );

    if (!sessionStorage.getItem("review-nudge-shown")) {
      sessionStorage.setItem("review-nudge-shown", "1");
      const timer = setTimeout(() => {
        toast("🚧 This app is under development!", {
          description: "Your review will help make the experience much better. Please share your feedback in the Review box under More → Feedback.",
          duration: 8000,
          action: {
            label: "Review Now",
            onClick: () => { window.location.href = "/more/feedback"; },
          },
        });
      }, 2000);
      return () => clearTimeout(timer);
    }
  }, [userId]);

  return (
    <div className="min-h-screen bg-background">
      <OfflineIndicator />
      <PinLockScreen />
      <ErrorBoundary>
        <main className="pb-20">{children}</main>
      </ErrorBoundary>
      <BottomNav />
      <AppTourController />
    </div>
  );
}

function AppTourController() {
  const { open, complete, skip } = useAppTour();
  if (!open) return null;
  // Skip the tour stop for the retired Wellness tab.
  const steps = APP_TOUR_STEPS.filter((step) => !step.selector?.includes("nav-wellness"));
  return (
    <AppTour
      steps={steps}
      onComplete={complete}
      onSkip={skip}
    />
  );
}
