"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import { signIn } from "next-auth/react";
import { WifiOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { useOnline } from "@/hooks/use-online";
import { toast } from "sonner";
import { PWAInstallButton } from "@/components/pwa/install-button";

export default function LoginPage() {
  const [googleLoading, setGoogleLoading] = useState(false);
  const isOnline = useOnline();

  // Auth.js starts the Google OAuth flow and returns to the app after login.
  const handleGoogleSignIn = async () => {
    if (googleLoading || !isOnline) return;
    setGoogleLoading(true);
    try {
      await signIn("google", { redirectTo: "/" });
    } catch {
      toast.error("Couldn't open Google sign-in. Please try again.");
      setGoogleLoading(false);
    }
  };

  return (
    <Card>
      <CardHeader className="text-center space-y-2 pb-2">
        <div className="mx-auto">
          <Image
            src="/logo.png"
            alt="MediFamily — Family Health Record App for India"
            width={240}
            height={72}
            className="mx-auto object-contain"
            style={{ marginTop: "-20px", marginBottom: "-20px" }}
            priority
          />
        </div>
        <h1 className="text-base font-semibold text-foreground pt-1">
          Family health record app for India
        </h1>
        <p className="text-xs text-muted-foreground px-2">
          Sign in to MediFamily — store prescriptions, scan lab reports,
          and track medicines for your whole family. Free, offline, in
          Hindi &amp; English.
        </p>
      </CardHeader>
      <CardContent>
        {!isOnline && (
          <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 dark:bg-amber-950 dark:border-amber-800 px-3 py-2.5 flex items-start gap-2">
            <WifiOff className="h-4 w-4 text-amber-600 mt-0.5 shrink-0" />
            <div className="text-xs">
              <p className="font-semibold text-amber-700 dark:text-amber-200">You&apos;re offline</p>
              <p className="text-amber-700/80 dark:text-amber-200/80">
                Sign in needs internet. Reconnect to continue.
              </p>
            </div>
          </div>
        )}

        {/* Show a helpful message when Google sign-in returns an error. */}
        <GoogleSignInError />
        <Button
          type="button"
          variant="outline"
          className="w-full mb-3 h-11"
          onClick={handleGoogleSignIn}
          disabled={googleLoading || !isOnline}
        >
          {googleLoading ? (
            "Opening Google..."
          ) : (
            <>
              <svg className="h-5 w-5 mr-2" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
                <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
              </svg>
              Sign in with Google
            </>
          )}
        </Button>

        <div className="mt-4">
          <PWAInstallButton />
        </div>
      </CardContent>
    </Card>
  );
}

function GoogleSignInError() {
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setHasError(new URLSearchParams(window.location.search).has("error"));
  }, []);

  if (!hasError) return null;
  return (
    <p role="alert" className="mb-3 text-sm text-destructive">
      Google sign-in failed. Please try again with your Gmail or Google Workspace account.
    </p>
  );
}
