"use client";

import { useState } from "react";
import Link from "next/link";
import { FileText, Plus, Search, UserRoundPen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { AppHeader } from "@/components/layout/app-header";
import { MemberAvatar } from "@/components/family/member-avatar";
import { MemberBiomarkerInsights } from "../../lab-insights/trends-and-ai-insights";
import type { AccessibleMember } from "../use-member-access";
import type { HealthRecord } from "@/lib/db/schema";
import { HomeVitalsCard, LogVitalDialog, useHomeVitals } from "./home-vitals";
import { MemberMedicines } from "./member-medicines";

function ReportNotes({ notes }: { notes: string }) {
  try {
    const report = JSON.parse(notes);
    if (report._type === "lab_analysis_v1" && Array.isArray(report.markers)) {
      return (
        <div className="space-y-2">
          {typeof report.summary === "string" && <p className="text-sm">{report.summary}</p>}
          {report.markers.map((marker: { name?: string; value?: string; normal_range?: string; explanation?: string; advice?: string }, index: number) => (
            <div key={index} className="rounded-lg border p-3 text-sm space-y-1">
              <p className="font-semibold">{marker.name} · {marker.value}</p>
              {marker.normal_range && <p className="text-xs text-muted-foreground">Reference range {marker.normal_range}</p>}
              {marker.explanation && <p>{marker.explanation}</p>}
              {marker.advice && <p>{marker.advice}</p>}
            </div>
          ))}
        </div>
      );
    }
  } catch { /* Older records contain plain text notes. */ }
  return <p className="whitespace-pre-wrap text-sm">{notes}</p>;
}

export function SharedMemberProfile({ member, records, reload }: { member: AccessibleMember; records: HealthRecord[]; reload: () => void }) {
  const homeVitals = useHomeVitals(member.id);
  const [search, setSearch] = useState("");
  const [editingId, setEditingId] = useState("");
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const canWrite = member.accessRole === "EDITOR";
  const filtered = records.filter((record) => [record.title, record.doctor_name, record.diagnosis, record.hospital_name, record.notes].some((value) => value?.toLowerCase().includes(search.trim().toLowerCase())));

  async function changeRecord(recordId: string, method: "PATCH" | "DELETE") {
    if (!canWrite) return;
    if (method === "DELETE" && !window.confirm("Delete this medical record?")) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/members/${encodeURIComponent(member.id)}/records/${encodeURIComponent(recordId)}`, {
        method,
        ...(method === "PATCH" ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title }) } : {}),
      });
      if (!response.ok) throw new Error("Couldn't update this record.");
      setEditingId("");
      toast.success(method === "DELETE" ? "Record deleted" : "Record updated");
      reload();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't update this record.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="pb-24">
      <AppHeader title="Shared profile" showBack />
      <div className="p-4 space-y-5">
        <section className="rounded-2xl bg-gradient-to-br from-[#17171A] to-[#243936] p-4 text-white space-y-4">
          <div className="flex items-center gap-3">
            <MemberAvatar name={member.name} avatarUrl={member.avatar_url} size="lg" />
            <div className="min-w-0 flex-1">
              <h1 className="text-xl font-bold break-words">{member.name}</h1>
              <p className="text-xs text-white/70">Shared by {member.sharedByName || "profile owner"}</p>
            </div>
            <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold">{canWrite ? "Co-Manager" : "Viewer"}</span>
          </div>
          <div className="text-sm text-white/80 space-y-1">
            {member.blood_group && <p>Blood group {member.blood_group}</p>}
            {member.allergies.length > 0 && <p>Allergies · {member.allergies.join(", ")}</p>}
            {member.chronic_conditions.length > 0 && <p>Conditions · {member.chronic_conditions.join(", ")}</p>}
          </div>
          {canWrite && <div className="space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <Link href={`/lab-insights?memberId=${encodeURIComponent(member.id)}`} className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-teal-300 px-2 py-2.5 text-center text-sm font-bold text-teal-950"><Plus className="h-4 w-4 shrink-0" /> Upload Lab Report</Link>
              <LogVitalDialog memberName={member.name} saveVital={homeVitals.saveVital} />
            </div>
            <Link href={`/family/${member.id}/edit`} className="flex items-center justify-center gap-2 rounded-xl border border-white/20 p-3 text-sm font-semibold"><UserRoundPen className="h-4 w-4" /> Edit</Link>
          </div>}
        </section>

        <MemberMedicines key={`${member.id}-${member.accessRole}`} memberId={member.id} canWrite={canWrite} onSaved={reload} />
        <HomeVitalsCard data={homeVitals} canWrite={canWrite} />
        <MemberBiomarkerInsights key={`${member.id}-${member.accessRole}`} memberId={member.id} />

        <section className="space-y-3">
          <h2 className="text-base font-bold">Medical records ({records.length})</h2>
          <div className="relative">
            <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
            <input className="w-full rounded-xl border bg-background p-2.5 pl-10 text-sm" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search records" aria-label="Search records" />
          </div>
          {filtered.length === 0 ? <p className="rounded-xl border border-dashed p-5 text-center text-sm text-muted-foreground">{search ? "No matching records." : "No saved records yet."}</p> : filtered.map((record) => (
            <details key={record.id} className="rounded-xl border bg-card p-4">
              <summary className="cursor-pointer flex items-start gap-3">
                <FileText className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
                <span className="min-w-0 flex-1"><span className="block font-semibold text-sm">{record.title}</span><span className="text-xs text-muted-foreground">{record.visit_date || record.created_at.slice(0, 10)}{record.hospital_name ? ` · ${record.hospital_name}` : ""}</span></span>
              </summary>
              <div className="space-y-3 pt-4">
                {record.doctor_name && <p className="text-sm">Doctor · {record.doctor_name}</p>}
                {record.diagnosis && <p className="whitespace-pre-wrap text-sm">{record.diagnosis}</p>}
                {record.notes && <ReportNotes notes={record.notes} />}
                {record.image_urls.filter((url) => /^https?:\/\/|^data:(?:image\/|application\/pdf;)/i.test(url)).map((url, index) => (
                  <a key={index} href={url} download={`report-${index + 1}`} target="_blank" rel="noopener noreferrer" className="block text-sm font-medium text-primary underline">Report attachment {index + 1}</a>
                ))}
                {canWrite && (editingId === record.id ? (
                  <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void changeRecord(record.id, "PATCH"); }}>
                    <Input aria-label="Record title" value={title} onChange={(event) => setTitle(event.target.value)} required />
                    <div className="flex gap-2"><Button size="sm" type="submit" disabled={busy}>Save title</Button><Button size="sm" type="button" variant="outline" onClick={() => setEditingId("")}>Cancel</Button></div>
                  </form>
                ) : <div className="flex gap-2">
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => { setEditingId(record.id); setTitle(record.title); }}>Edit title</Button>
                  <Button size="sm" variant="ghost" className="text-destructive" disabled={busy} onClick={() => changeRecord(record.id, "DELETE")}>Delete record</Button>
                </div>)}
              </div>
            </details>
          ))}
        </section>
      </div>
    </div>
  );
}
