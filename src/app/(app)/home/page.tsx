"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { Activity, AlertCircle, ArrowUpRight, CalendarDays, CheckCircle2, FileText, Pill, Plus, TestTube, UserPlus } from "lucide-react";
import { GlobalSearch } from "@/components/home/global-search";
import { MemberAvatar } from "@/components/family/member-avatar";
import { useAuthStore } from "@/stores/auth-store";
import type { CareCircleMember } from "@/app/api/members/summary/route";

function formatReportDate(date: string) {
  return new Date(date).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

function SnapshotChip({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "flagged" | "normal" }) {
  const styles = {
    neutral: "bg-muted text-muted-foreground",
    flagged: "bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300",
    normal: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300",
  };
  return <span className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium ${styles[tone]}`}>{children}</span>;
}

function MemberHealthCard({ member }: { member: CareCircleMember }) {
  const relation = member.isSelf ? "You (Self)" : member.relation === "self" ? "Shared profile" : member.relation.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
  return (
    <Link
      href={`/family/${member.id}`}
      className="group flex h-full min-w-0 flex-col rounded-2xl border border-border bg-card p-4 shadow-sm transition-colors hover:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary sm:p-5"
    >
      {/* Profile identity and access role. */}
      <div className="flex items-start gap-3">
        <MemberAvatar name={member.name} avatarUrl={member.avatarUrl ?? undefined} size="lg" />
        <div className="min-w-0 flex-1">
          <h3 className="break-words text-lg font-semibold leading-tight tracking-tight">{member.name}</h3>
          <p className="mt-1 text-sm text-muted-foreground">{relation}</p>
          {member.accessRole !== "OWNER" && (
            <span className="mt-2 inline-block rounded-md bg-primary/10 px-2 py-1 text-[11px] font-semibold text-primary">
              Shared • {member.accessRole === "EDITOR" ? "Co-Manager" : "View Only"}
            </span>
          )}
        </div>
        <ArrowUpRight className="h-4 w-4 shrink-0 text-muted-foreground transition-colors group-hover:text-primary" aria-hidden="true" />
      </div>

      {/* Current clinical snapshot, with explicit empty and unknown states. */}
      <div className="mt-5 flex flex-wrap gap-2 border-t border-border pt-4">
        {member.flaggedCount > 0 ? (
          <SnapshotChip tone="flagged"><AlertCircle className="h-3.5 w-3.5" />{member.flaggedCount} flagged</SnapshotChip>
        ) : member.biomarkerCount === 0 ? (
          <SnapshotChip><TestTube className="h-3.5 w-3.5" />No labs yet</SnapshotChip>
        ) : member.unknownCount > 0 ? (
          <SnapshotChip><TestTube className="h-3.5 w-3.5" />Status unconfirmed</SnapshotChip>
        ) : (
          <SnapshotChip tone="normal"><CheckCircle2 className="h-3.5 w-3.5" />All normal</SnapshotChip>
        )}
        {member.activeMedicineCount > 0 && (
          <SnapshotChip><Pill className="h-3.5 w-3.5" />{member.activeMedicineCount} long-term {member.activeMedicineCount === 1 ? "med" : "meds"}</SnapshotChip>
        )}
        {member.latestVital && (
          <SnapshotChip><Activity className="h-3.5 w-3.5" />{member.latestVital.label} {member.latestVital.value}</SnapshotChip>
        )}
      </div>
      <div className="mt-auto flex items-center gap-1.5 pt-4 text-xs text-muted-foreground">
        <CalendarDays className="h-3.5 w-3.5" />
        {member.lastReportDate ? `Last report: ${formatReportDate(member.lastReportDate)}` : "No reports saved"}
      </div>
    </Link>
  );
}

function PendingActionsBanner({ members }: { members: CareCircleMember[] }) {
  const claimCount = members.filter((member) => member.isClaimable).length;
  const partialMembers = members.filter((member) => member.partialReportCount > 0);
  if (!claimCount && partialMembers.length === 0) return null;

  return (
    <section aria-labelledby="pending-actions-heading" className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
      <h2 id="pending-actions-heading" className="flex items-center gap-2 text-sm font-semibold"><AlertCircle className="h-4 w-4" />Pending actions</h2>
      <div className="mt-2 space-y-2 text-sm">
        {claimCount > 0 && (
          <Link href="/family" className="flex items-center justify-between gap-2 rounded-lg py-1 font-medium hover:underline">
            Claim Your Profile ({claimCount} {claimCount === 1 ? "invite" : "invites"}) <ArrowUpRight className="h-4 w-4 shrink-0" />
          </Link>
        )}
        {partialMembers.map((member) => (
          <Link key={member.id} href={`/family/${member.id}`} className="flex items-center justify-between gap-2 rounded-lg py-1 font-medium hover:underline">
            <span>{member.name}: {member.partialReportCount} partial {member.partialReportCount === 1 ? "report" : "reports"} · Review in Records</span><ArrowUpRight className="h-4 w-4 shrink-0" />
          </Link>
        ))}
      </div>
    </section>
  );
}

export default function HomePage() {
  const user = useAuthStore((state) => state.user);
  const [members, setMembers] = useState<CareCircleMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [reloadCount, setReloadCount] = useState(0);

  // Reload saved snapshots on arrival and when returning to the app.
  useEffect(() => {
    if (!user?.id) return;
    let controller: AbortController | undefined;
    async function loadCareCircle() {
      controller?.abort();
      const request = new AbortController();
      controller = request;
      try {
        const response = await fetch("/api/members/summary", { cache: "no-store", signal: request.signal });
        if (!response.ok) throw new Error("Could not load Care Circle");
        const result: { userId: string; members: CareCircleMember[] } = await response.json();
        if (request.signal.aborted) return;
        if (result.userId !== user?.id) throw new Error("Account changed");
        setMembers(result.members);
        setError(false);
      } catch {
        if (!request.signal.aborted) {
          setMembers([]);
          setError(true);
        }
      } finally {
        if (!request.signal.aborted) setLoading(false);
      }
    }
    setLoading(true);
    void loadCareCircle();
    window.addEventListener("focus", loadCareCircle);
    window.addEventListener("online", loadCareCircle);
    return () => {
      controller?.abort();
      window.removeEventListener("focus", loadCareCircle);
      window.removeEventListener("online", loadCareCircle);
    };
  }, [user?.id, reloadCount]);

  const myProfile = members.find((member) => member.isClaimedSelf) ?? members.find((member) => member.isSelf);
  const familyMembers = members.filter((member) => member.id !== myProfile?.id);
  const firstName = (myProfile?.name || user?.name)?.trim().split(/\s+/)[0];
  const gridClasses = "grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3";

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-5 sm:px-6 sm:py-8">
      {/* Compact title, greeting and primary actions. */}
      <header className="space-y-4 border-b border-border pb-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">Care Circle</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">{firstName ? `Hi, ${firstName}` : "Welcome"}</h1>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href="/lab-insights" className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-primary px-3.5 text-sm font-semibold text-primary-foreground hover:bg-primary/90"><Plus className="h-4 w-4" />Upload Report</Link>
            <Link href="/family/add" className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-border bg-card px-3.5 text-sm font-semibold hover:bg-muted"><UserPlus className="h-4 w-4" />Add Member</Link>
          </div>
        </div>
        <GlobalSearch />
      </header>

      {!loading && !error && <PendingActionsBanner members={members} />}

      {/* Pinned self profile, followed by the rest of the care circle. */}
      {loading ? (
        <div role="status" className="rounded-2xl border border-border p-6 text-sm text-muted-foreground">Loading your care circle…</div>
      ) : error ? (
        <div role="alert" className="rounded-2xl border border-border p-5 text-sm">
          <p>Couldn&apos;t load your care circle. Check your connection and try again.</p>
          <button type="button" onClick={() => setReloadCount((count) => count + 1)} className="mt-3 font-semibold text-primary">Try again</button>
        </div>
      ) : (
        <>
          {myProfile && (
            <section aria-labelledby="self-profile-heading" className="space-y-3">
              <h2 id="self-profile-heading" className="text-lg font-semibold tracking-tight">My Profile</h2>
              <div className="max-w-xl"><MemberHealthCard member={myProfile} /></div>
            </section>
          )}
          <section aria-labelledby="family-heading" className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="family-heading" className="text-lg font-semibold tracking-tight">Family &amp; Shared with Me</h2>
              <span className="text-xs text-muted-foreground">{familyMembers.length} {familyMembers.length === 1 ? "profile" : "profiles"}</span>
            </div>
            {familyMembers.length ? (
              <div className={gridClasses}>{familyMembers.map((member) => <MemberHealthCard key={member.id} member={member} />)}</div>
            ) : (
              <div className="rounded-2xl border border-dashed border-border p-6 text-center">
                <FileText className="mx-auto mb-2 h-6 w-6 text-muted-foreground" />
                <p className="text-sm text-muted-foreground">Add a family member to see their health snapshot here.</p>
                <Link href="/family/add" className="mt-3 inline-flex items-center gap-1 text-sm font-semibold text-primary"><Plus className="h-4 w-4" />Add Member</Link>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
