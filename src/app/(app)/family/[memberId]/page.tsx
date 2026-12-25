"use client";

import { use, useState, useDeferredValue } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Edit,
  Search,
  FileText,
  Plus,
  ArrowUpRight,
  Trash2,
  Droplets,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { AppHeader } from "@/components/layout/app-header";
import { RecordCard } from "@/components/records/record-card";
import { LoadingSpinner } from "@/components/common/loading-spinner";
import { useMember, useMembers } from "@/hooks/use-members";
import { useRecords } from "@/hooks/use-records";
import { RELATION_LABELS, RECORD_TYPE_LABELS } from "@/constants/config";
import type { RecordType } from "@/lib/db/schema";
import { toast } from "sonner";
import { MemberAvatar } from "@/components/family/member-avatar";
import { cn } from "@/lib/utils";
import { MemberBiomarkerInsights } from "../../lab-insights/trends-and-ai-insights";
import { useAccessibleMember, type MemberHealthRecord } from "../use-member-access";
import { MemberRecordCard } from "./member-record-card";
import { ShareProfileDialog } from "./share-profile-dialog";
import { SharedMemberProfile } from "./shared-member-profile";
import { HomeVitalsCard, LogVitalDialog, useHomeVitals } from "./home-vitals";
import { ExportPdfButton } from "./export-pdf-button";
import { MedicalBaselineStrip } from "./medical-baseline";
import { readMedicalBaseline } from "@/app/api/members/medical-baseline";
import { MemberMedicines } from "./member-medicines";
import { useSpecialtyFilter } from "./specialty-filters";

import { MemberProfileTabs, type MemberProfileTab } from "./member-profile-tabs";

// Plain-language chip labels (R1 elder-friendly spec).
const FILTER_PLAIN_LABELS: Record<RecordType, string> = {
  prescription: "Medicines",
  lab_report: "Blood tests",
  vaccination: "Vaccines",
  bill: "Bills",
  discharge_summary: "Hospital",
  other: "Other",
};

export default function MemberDetailPage({
  params,
}: {
  params: Promise<{ memberId: string }>;
}) {
  const { memberId } = use(params);
  const access = useAccessibleMember(memberId);
  if (access.loading) return <LoadingSpinner className="py-12" />;
  if (!access.data) return <div><AppHeader title="Profile unavailable" showBack /><p className="p-6 text-center text-muted-foreground">{access.error}</p></div>;
  if (access.data.member.isShared) {
    return <SharedMemberProfile key={memberId} {...access.data} reload={access.reload} />;
  }
  return <OwnedMemberDetail key={memberId} memberId={memberId} serverData={access.data} reload={access.reload} />;
}

function OwnedMemberDetail({ memberId, serverData, reload }: { memberId: string; serverData: NonNullable<ReturnType<typeof useAccessibleMember>["data"]>; reload: () => void }) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<MemberProfileTab>("insights");
  const homeVitals = useHomeVitals(memberId);
  const { member: localMember, isLoading } = useMember(memberId);
  const member = localMember?.user_id === serverData.member.user_id ? localMember : serverData.member;
  // Use the authorized server profile for the latest baseline, even with a local member cache.
  const baseline = readMedicalBaseline(serverData.member);
  const { deleteMember } = useMembers();
  const { records: localRecords, isLoading: recordsLoading } = useRecords(memberId);
  const records: MemberHealthRecord[] = [
    ...serverData.records.map((record) => ({ ...(localRecords || []).find((local) => local.id === record.id), ...record })),
    ...(localRecords || []).filter((local) => !serverData.records.some((record) => record.id === local.id) && !serverData.deletedRecordIds?.includes(local.id)),
  ].sort((a, b) => (b.visit_date || b.created_at).localeCompare(a.visit_date || a.created_at));

  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [typeFilter, setTypeFilter] = useState<RecordType | "all">("all");
  const [search, setSearch] = useState("");
  // Apply the current search and record type to the selected specialty.
  const { pills, filteredItems } = useSpecialtyFilter(records);
  const query = useDeferredValue(search.trim().toLowerCase());
  const searchResults = query.length < 2 ? filteredItems : filteredItems.filter((record) =>
    [record.title, record.doctor_name, record.hospital_name, record.diagnosis, record.notes, record.raw_ocr_text, ...record.tags]
      .some((value) => value?.toLowerCase().includes(query))
  );
  const filteredRecords = searchResults.filter((record) => typeFilter === "all" || record.type === typeFilter);
  const recordCount = (records || []).length;
  const latestRecord = filteredRecords[0];

  if (isLoading) {
    return (
      <div>
        <AppHeader title="Loading..." showBack />
        <LoadingSpinner className="py-12" />
      </div>
    );
  }
  if (!member) {
    return (
      <div>
        <AppHeader title="Not Found" showBack />
        <p className="text-center text-muted-foreground py-12">Member not found.</p>
      </div>
    );
  }

  const age = dobAge(member.date_of_birth);
  const isSelf = !!serverData.member.selfUserId || member.relation === "self";
  const role = isSelf ? "You (Self)" : RELATION_LABELS[member.relation] || member.relation;

  return (
    <div className="max-w-5xl mx-auto pb-6 bg-background">
      {/* Compact identity and wrapping actions keep Insights close to the fold. */}
      <div
        className="text-white rounded-b-[28px] overflow-hidden px-4 pt-4 pb-5"
        style={{
          background:
            "radial-gradient(ellipse at top right, rgba(232,168,160,0.12) 0%, transparent 55%), radial-gradient(ellipse at bottom left, rgba(144,188,232,0.08) 0%, transparent 50%), linear-gradient(180deg, #0F0F11 0%, #17171A 100%)",
        }}
      >
        <div className="flex items-center justify-between">
          <button
            onClick={() => router.back()}
            aria-label="Back"
            className="h-9 w-9 rounded-xl bg-white/10 border border-white/10 flex items-center justify-center active:scale-95 transition-transform"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <p className="font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-white/55">
            FAMILY · RECORDS
          </p>
          <Link href={`/family/${memberId}/edit`} aria-label="Edit">
            <button className="h-9 w-9 rounded-xl bg-white/10 border border-white/10 flex items-center justify-center active:scale-95 transition-transform">
              <Edit className="h-4 w-4" />
            </button>
          </Link>
        </div>

        {/* Member identity row */}
        <div className="flex items-center gap-3 mt-3">
          <div className="shrink-0">
            <MemberAvatar
              name={member.name}
              avatarUrl={member.avatar_url}
              size="lg"
            />
          </div>
          <div className="flex-1 min-w-0">
            <h1 className="text-[26px] font-bold tracking-tight leading-none truncate">
              {member.name}
            </h1>
            <p className="text-[12.5px] text-white/60 font-medium mt-1.5">
              {role} · Owner
              {age != null ? ` · Age ${age}` : ""}
            </p>
            <div className="flex items-center gap-1.5 mt-2">
              {member.blood_group && (
                <div className="inline-flex items-center gap-1 bg-white/10 border border-white/10 rounded-full px-2.5 py-0.5">
                  <Droplets className="h-3 w-3 text-red-400" />
                  <span className="text-[10.5px] font-bold">{member.blood_group}</span>
                </div>
              )}
              {recordCount > 0 && (
                <div className="inline-flex items-center bg-white/10 border border-white/10 rounded-full px-2.5 py-0.5">
                  <span className="font-mono text-[10px] font-bold tracking-wider">
                    {recordCount} RECORDS
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Quick actions use the current member for both lab reports and home readings. */}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Link href={`/lab-insights?memberId=${encodeURIComponent(memberId)}`} className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-teal-300 px-2 py-2.5 text-center text-sm font-bold text-teal-950 transition-colors hover:bg-teal-200">
            <Plus className="h-4 w-4 shrink-0" /> Upload Report
          </Link>
          <LogVitalDialog memberName={member.name} saveVital={homeVitals.saveVital} />
        </div>

        <div className="flex flex-wrap items-center gap-2 mt-2">
          <ExportPdfButton member={serverData.member} records={records} />
          {serverData.member.accessRole === "OWNER" && <ShareProfileDialog memberId={memberId} memberName={member.name} />}
        </div>
      </div>

      <div className="px-4 pt-4 space-y-4">
        <MemberProfileTabs activeTab={activeTab} onSelectTab={setActiveTab} />
        <div hidden={activeTab !== "medicines"}><MemberMedicines memberId={memberId} canWrite={serverData.member.accessRole === "OWNER"} onSaved={reload} /></div>
        <div hidden={activeTab !== "vitals"} className="space-y-3"><div className="w-fit rounded-xl bg-foreground"><LogVitalDialog memberName={member.name} saveVital={homeVitals.saveVital} /></div><HomeVitalsCard data={homeVitals} canWrite /></div>
        <div hidden={activeTab !== "insights"}>
          <MedicalBaselineStrip memberId={memberId} baseline={baseline}
            canWrite={serverData.member.accessRole === "OWNER"} reload={reload} />
          <MemberBiomarkerInsights key={JSON.stringify(baseline)} memberId={memberId} />
        </div>
        <section hidden={activeTab !== "records"} className="space-y-4">
          <div className="relative"><Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" /><input aria-label="Search records" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search records" className="w-full h-11 rounded-xl border bg-background pl-10 pr-4 text-sm" /></div>
        {/* Quick access to the most recent medical record. */}
        {latestRecord && !search && (
          <div className="rounded-2xl bg-[#ECE7F6]/50 border border-[#4A3B7A]/15 p-4">
            <div className="flex items-center gap-2 mb-1.5">
              <div className="h-6 w-6 rounded-lg bg-[#4A3B7A]/15 text-[#4A3B7A] flex items-center justify-center">
                <FileText className="h-3 w-3" />
              </div>
              <span className="font-mono text-[9.5px] font-extrabold uppercase tracking-[0.14em] text-[#4A3B7A]">
                Latest record
              </span>
            </div>
            <p className="text-[13px] font-medium text-foreground/85 leading-relaxed">
              <b className="font-bold">{latestRecord.title}</b>
              {latestRecord.doctor_name ? ` from Dr. ${latestRecord.doctor_name}` : ""}
              {latestRecord.visit_date
                ? ` on ${new Date(latestRecord.visit_date).toLocaleDateString("en-IN", {
                    day: "numeric",
                    month: "short",
                  })}`
                : ""}
              .
            </p>
            <Link
              href={serverData.records.some((record) => record.id === latestRecord.id) ? `#record-${latestRecord.id}` : `/records/${latestRecord.id}`}
              className="mt-2 inline-flex items-center gap-1 text-[11.5px] font-bold text-[#4A3B7A]"
            >
              Read full record <ArrowUpRight className="h-3 w-3" />
            </Link>
          </div>
        )}

        {/* Compare Lab Reports CTA — only when member has 2+ saved
            lab_reports. Tapping opens the side-by-side trend view. */}
        {(records || []).filter((r) => r.type === "lab_report").length >= 2 && (
          <Link
            href={`/lab-compare/${memberId}`}
            className="block rounded-2xl border border-[#4A3B7A]/20 bg-white p-3.5 active:scale-[0.99] transition-transform"
          >
            <div className="flex items-center gap-3">
              <div className="h-9 w-9 rounded-lg bg-[#4A3B7A]/10 text-[#4A3B7A] flex items-center justify-center shrink-0">
                <ArrowUpRight className="h-4 w-4" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-[13px] font-bold text-foreground">Compare Lab Reports</p>
                <p className="text-[11px] text-muted-foreground">
                  See what got better or worse since the last test
                </p>
              </div>
            </div>
          </Link>
        )}

        <h2 className="text-base font-bold">Records &amp; Timeline</h2>

        {pills}

        {/* Filter chips — plain-language + counts */}
        {!recordsLoading && (records || []).length > 0 && (
          <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar -mx-4 px-4">
            <R1Chip
              active={typeFilter === "all"}
              onClick={() => setTypeFilter("all")}
              label="All"
              count={searchResults.length}
            />
            {(Object.keys(RECORD_TYPE_LABELS) as RecordType[]).map((value) => {
              const count = searchResults.filter(
                (r) => r.type === value
              ).length;
              if (count === 0 && typeFilter !== value) return null;
              return (
                <R1Chip
                  key={value}
                  active={typeFilter === value}
                  onClick={() => setTypeFilter(value)}
                  label={FILTER_PLAIN_LABELS[value] || RECORD_TYPE_LABELS[value]}
                  count={count}
                />
              );
            })}
          </div>
        )}

        {/* Records list */}
        {recordsLoading ? (
          <LoadingSpinner className="py-12" />
        ) : filteredRecords.length === 0 ? (
          <div className="rounded-2xl border-2 border-dashed border-border/60 py-14 text-center">
            <div className="h-16 w-16 rounded-3xl bg-muted/60 flex items-center justify-center mx-auto mb-4">
              <FileText className="h-8 w-8 text-muted-foreground/30" />
            </div>
            <p className="text-[15px] font-bold">
              {recordCount ? "No matching records" : "No records yet"}
            </p>
            <p className="text-[12px] text-muted-foreground mt-1 max-w-[240px] mx-auto leading-relaxed">
              {search
                ? "Try a different search"
                : recordCount ? "Try a different filter." : `Add ${member.name.split(" ")[0]}'s first record — take a photo of any test, prescription or doctor note.`}
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {filteredRecords.map((record) => (
              serverData.records.some((server) => server.id === record.id)
                ? <MemberRecordCard key={record.id} record={record} canWrite reload={reload} owned hasLocalRecord={(localRecords || []).some((local) => local.id === record.id)} />
                : <RecordCard key={record.id} record={record} />
            ))}
          </div>
        )}

        </section>

        {/* Delete (kept for non-self members) */}
        {!isSelf && (
          <div className="pt-8 pb-2">
            {!showDeleteConfirm ? (
              <button
                onClick={() => setShowDeleteConfirm(true)}
                className="w-full flex items-center justify-center gap-1.5 py-3 text-[11px] text-muted-foreground/50 hover:text-destructive transition-colors"
              >
                <Trash2 className="h-3.5 w-3.5" /> Delete member
              </button>
            ) : (
              <div className="rounded-2xl border border-destructive/20 bg-destructive/5 p-4 space-y-3">
                <p className="text-[13px] font-semibold text-destructive">
                  Delete {member.name}? All data will be permanently removed.
                </p>
                <div className="flex gap-2">
                  <Button
                    variant="destructive"
                    className="flex-1 rounded-xl"
                    disabled={isDeleting}
                    onClick={async () => {
                      setIsDeleting(true);
                      try {
                        await deleteMember(memberId);
                        toast.success(`${member.name} deleted`);
                        router.replace("/family");
                      } catch (err) {
                        console.error("Delete failed:", err);
                        toast.error("Failed to delete member");
                        setIsDeleting(false);
                      }
                    }}
                  >
                    {isDeleting ? "Deleting..." : "Yes, Delete"}
                  </Button>
                  <Button
                    variant="outline"
                    className="flex-1 rounded-xl"
                    onClick={() => setShowDeleteConfirm(false)}
                    disabled={isDeleting}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>


    </div>
  );
}

function R1Chip({
  active,
  onClick,
  label,
  count,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  count: number;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "shrink-0 inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full text-[12px] font-bold transition-colors",
        active
          ? "bg-foreground text-background"
          : "bg-muted/50 text-foreground/80 hover:bg-muted border border-border/40"
      )}
    >
      <span>{label}</span>
      <span
        className={cn(
          "font-mono text-[10px] font-bold",
          active ? "text-background/70" : "text-muted-foreground"
        )}
      >
        {count}
      </span>
    </button>
  );
}

function dobAge(dob?: string): number | null {
  if (!dob) return null;
  const d = new Date(dob);
  if (Number.isNaN(d.getTime())) return null;
  const now = new Date();
  let age = now.getFullYear() - d.getFullYear();
  const m = now.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < d.getDate())) age--;
  return age;
}
