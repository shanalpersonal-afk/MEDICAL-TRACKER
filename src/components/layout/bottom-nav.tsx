"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Home, MoreHorizontal, ScanLine, Building2, ListChecks, Plus, Users, LogOut, Settings, Pill, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useLocale } from "@/lib/i18n/use-locale";
import { useSettingsStore } from "@/stores/settings-store";
import { useAuth } from "@/hooks/use-auth";

// Family mode has three primary destinations.
const familyNav = [
  { href: "/home", labelKey: "nav.home", label: "Home", icon: Home, tourKey: "nav-home" },
  { href: "/lab-insights", labelKey: "", label: "Upload Report", icon: Plus, isFab: true, tourKey: "nav-upload" },
  { href: "/more", labelKey: "nav.more", label: "More", icon: MoreHorizontal, tourKey: "nav-more" },
];

// Keep the dedicated care-home workspace's resident and round actions.
const careHomeNav = [
  { href: "/home", labelKey: "nav.home", label: "Home", icon: Home, tourKey: "nav-home" },
  { href: "/residents", labelKey: "", label: "Residents", icon: Building2, tourKey: "nav-residents" },
  { href: "/round", labelKey: "", label: "Round", icon: ListChecks, isFab: true, tourKey: "nav-round" },
  { href: "/scan", labelKey: "nav.scan", label: "Scan", icon: ScanLine, tourKey: "nav-scan" },
  { href: "/more", labelKey: "nav.more", label: "More", icon: MoreHorizontal, tourKey: "nav-more" },
];

function AccountMenu({ onClose }: { onClose: () => void }) {
  const { session, signOut } = useAuth();
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState(false);

  async function handleSignOut() {
    setSigningOut(true);
    setSignOutError(false);
    try {
      await signOut();
      onClose();
    } catch {
      setSignOutError(true);
      setSigningOut(false);
    }
  }

  return (
    <div className="absolute bottom-full right-0 z-10 w-full max-w-sm rounded-t-2xl border border-border bg-card p-4 shadow-xl sm:right-4 sm:mb-2 sm:rounded-2xl" id="account-menu">
      <div className="flex items-start justify-between gap-3 border-b border-border pb-3">
        <div className="min-w-0">
          <h2 className="font-semibold">Account</h2>
          <p className="mt-1 break-all text-sm text-muted-foreground">{session?.user?.email}</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close account menu" className="rounded-lg p-2 text-muted-foreground hover:bg-muted"><X className="h-5 w-5" /></button>
      </div>
      {/* Secondary destinations and the existing authentication action. */}
      <div className="mt-2 space-y-1 text-sm font-medium">
        <Link href="/family" onClick={onClose} className="flex min-h-11 items-center gap-3 rounded-lg px-2 hover:bg-muted"><Users className="h-5 w-5 text-primary" />Family Management</Link>
        <Link href="/medicine" onClick={onClose} className="flex min-h-11 items-center gap-3 rounded-lg px-2 hover:bg-muted"><Pill className="h-5 w-5 text-primary" />Quick Scan Medicine Strip</Link>
        <Link href="/more" onClick={onClose} className="flex min-h-11 items-center gap-3 rounded-lg px-2 hover:bg-muted"><Settings className="h-5 w-5 text-primary" />More settings &amp; tools</Link>
        <button type="button" disabled={signingOut} onClick={handleSignOut} className="flex min-h-11 w-full items-center gap-3 rounded-lg px-2 text-left text-destructive hover:bg-muted disabled:opacity-60"><LogOut className="h-5 w-5" />{signingOut ? "Signing out…" : "Sign Out"}</button>
        {signOutError && <p role="alert" className="text-xs text-destructive">Couldn&apos;t sign out. Try again.</p>}
      </div>
    </div>
  );
}

export function BottomNav() {
  const pathname = usePathname();
  const { t } = useLocale();
  const careHomeMode = useSettingsStore((s) => s.careHomeMode);
  const navItems = careHomeMode ? careHomeNav : familyNav;
  const [moreOpen, setMoreOpen] = useState(false);

  useEffect(() => { setMoreOpen(false); }, [pathname, careHomeMode]);
  useEffect(() => {
    if (!moreOpen) return;
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setMoreOpen(false);
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [moreOpen]);

  return (
    <nav aria-label="Primary navigation" className="fixed bottom-0 left-0 right-0 z-50 bg-background border-t safe-area-bottom">
      {moreOpen && <>
        <button type="button" aria-label="Dismiss account menu" onClick={() => setMoreOpen(false)} className="fixed inset-0 -z-10 bg-black/20" />
        <AccountMenu onClose={() => setMoreOpen(false)} />
      </>}
      <div className="relative flex h-16 max-w-lg items-center justify-around bg-background px-2 mx-auto">
        {navItems.map((item) => {
          const isActive = pathname === item.href || pathname.startsWith(item.href + "/") || (!careHomeMode && item.href === "/home" && pathname.startsWith("/family/"));
          const Icon = item.icon;
          const label = item.labelKey ? t(item.labelKey) : item.label;
          const itemClass = cn("flex min-w-[72px] flex-col items-center justify-center gap-1 py-1", isActive ? "text-primary" : "text-muted-foreground hover:text-foreground");

          if (!careHomeMode && item.href === "/more") {
            return (
              <button key={item.href} type="button" data-tour={item.tourKey} aria-expanded={moreOpen} aria-controls={moreOpen ? "account-menu" : undefined} onClick={() => setMoreOpen((open) => !open)} className={cn(itemClass, moreOpen && "text-primary")}>
                <Icon className="h-5 w-5" /><span className="text-xs font-medium">{label}</span>
              </button>
            );
          }
          if (item.isFab) {
            return (
              <Link key={item.href} href={item.href} data-tour={item.tourKey} aria-current={isActive ? "page" : undefined} className="flex flex-col items-center justify-center -mt-5">
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg"><Icon className="h-6 w-6" /></div>
                <span className="mt-1 text-xs font-medium">{label}</span>
              </Link>
            );
          }
          return (
            <Link key={item.href} href={item.href} data-tour={item.tourKey} aria-current={isActive ? "page" : undefined} className={itemClass}>
              <Icon className="h-5 w-5" /><span className="text-xs font-medium">{label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
