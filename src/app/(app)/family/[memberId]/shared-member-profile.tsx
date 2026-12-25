"use client";

import { useState } from "react";
import Link from "next/link";
import { Plus, Search, UserRoundPen } from "lucide-react";
import { AppHeader } from "@/components/layout/app-header";
import { MemberAvatar } from "@/components/family/member-avatar";
import { MemberBiomarkerInsights } from "../../lab-insights/trends-and-ai-insights";
import type { AccessibleMember, MemberHealthRecord } from "../use-member-access";
import { MemberRecordCard } from "./member-record-card";
import { HomeVitalsCard, LogVitalDialog, useHomeVitals } from "./home-vitals";
import { ExportPdfButton } from "./export-pdf-button";
import { MedicalBaselineStrip } from "./medical-baseline";
import { readMedicalBaseline } from "@/app/api/members/medical-baseline";
import { MemberMedicines } from "./member-medicines";
import { useSpecialtyFilter } from "./specialty-filters";

import { MemberProfileTabs, type MemberProfileTab } from "./member-profile-tabs";

export function SharedMemberProfile({ member, records, reload }: { member: AccessibleMember; records: MemberHealthRecord[]; reload: () => void }) {
  const homeVitals = useHomeVitals(member.id);
  const [activeTab, setActiveTab] = useState<MemberProfileTab>("insights");
  const [search, setSearch] = useState("");
  const canWrite = member.accessRole === "EDITOR";
  const baseline = readMedicalBaseline(member);
  const { pills, filteredItems } = useSpecialtyFilter(records);
  const filtered = [...filteredItems].sort((a, b) => (b.visit_date || b.created_at).localeCompare(a.visit_date || a.created_at)).filter((record) => [record.title, record.doctor_name, record.diagnosis, record.hospital_name, record.notes].some((value) => value?.toLowerCase().includes(search.trim().toLowerCase())));

  return (
    <div className="max-w-5xl mx-auto pb-6">
      <AppHeader title="Shared profile" showBack />
      <div className="p-4 space-y-5">
        {/* Keep identity, access and actions together in a compact header. */}
        <section className="rounded-2xl bg-gradient-to-br from-[#17171A] to-[#243936] p-4 text-white space-y-4">
          <div className="flex items-center gap-3">
            <MemberAvatar name={member.name} avatarUrl={member.avatar_url} size="lg" />
            <div className="min-w-0 flex-1">
              <h1 className="text-xl font-bold break-words">{member.name}</h1>
              <p className="text-xs text-white/70">Shared by {member.sharedByName || "profile owner"}</p>
            </div>
            <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold">{canWrite ? "Co-Manager • View & Upload" : "View Only"}</span>
          </div>
          <div className="text-sm text-white/80 space-y-1">
            <p>{records.length} records</p>
            {member.blood_group && <p>Blood group {member.blood_group}</p>}
          </div>
          {canWrite && <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Link href={`/lab-insights?memberId=${encodeURIComponent(member.id)}`} className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-teal-300 px-2 py-2.5 text-center text-sm font-bold text-teal-950"><Plus className="h-4 w-4 shrink-0" /> Upload Report</Link>
              <LogVitalDialog memberName={member.name} saveVital={homeVitals.saveVital} />
            </div>
          </div>}
          <div className="flex flex-wrap items-center gap-2">
            <ExportPdfButton member={member} records={records} />
            {canWrite && <Link href={`/family/${member.id}/edit`} className="inline-flex items-center justify-center gap-2 rounded-full border border-white/20 px-3 py-2 text-sm font-semibold"><UserRoundPen className="h-4 w-4" /> Edit</Link>}
          </div>
        </section>

        <MemberProfileTabs activeTab={activeTab} onSelectTab={setActiveTab} />
        <div hidden={activeTab !== "medicines"}><MemberMedicines key={`${member.id}-${member.accessRole}`} memberId={member.id} canWrite={canWrite} onSaved={reload} /></div>
        <div hidden={activeTab !== "vitals"} className="space-y-3">{canWrite && <div className="w-fit rounded-xl bg-foreground"><LogVitalDialog memberName={member.name} saveVital={homeVitals.saveVital} /></div>}<HomeVitalsCard data={homeVitals} canWrite={canWrite} /></div>
        <div hidden={activeTab !== "insights"}>
          <MedicalBaselineStrip memberId={member.id} baseline={baseline} canWrite={canWrite} reload={reload} />
          <MemberBiomarkerInsights key={`${member.accessRole}-${JSON.stringify(baseline)}`} memberId={member.id} />
        </div>

        <section hidden={activeTab !== "records"} className="space-y-3">
          <h2 className="text-base font-bold">Records &amp; Timeline ({records.length})</h2>
          {pills}
          <div className="relative">
            <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
            <input className="w-full rounded-xl border bg-background p-2.5 pl-10 text-sm" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search records" aria-label="Search records" />
          </div>
          {filtered.length === 0 ? <p className="rounded-xl border border-dashed p-5 text-center text-sm text-muted-foreground">{records.length ? "No matching records." : "No saved records yet."}</p> : filtered.map((record) => (
            <MemberRecordCard key={record.id} record={record} canWrite={canWrite} reload={reload} />
          ))}
        </section>
      </div>
    </div>
  );
}
