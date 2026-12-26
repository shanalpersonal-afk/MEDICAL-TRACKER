"use client";

import { readDiagnosticDetails } from "@/lib/export/diagnostic-details";
import { useState } from "react";
import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { RECORD_TYPE_LABELS } from "@/constants/config";
import { readClinicalList, readStructuredData, readTestChecklist, recordDate, timelineCategory } from "@/app/api/members/[id]/records/timeline";
import { AdvisedTestBadge, type ReportNavigation } from "./advised-test-badge";
import type { MemberHealthRecord } from "../use-member-access";
import { SpecialtyBadge } from "./specialty-filters";
import { db } from "@/lib/db/dexie";
import { RetryMissingPagesDialog } from "./retry-missing-pages-dialog";
import { extractionMetaSchema } from "@/app/api/lab-insights/extraction-meta";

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

export type TimelineRecord = MemberHealthRecord & {
  doctorName?: string | null;
  facilityName?: string | null;
  structuredData?: unknown;
  medicines?: {
    id: string;
    name: string;
    dosage: string | null;
    frequency: string | null;
    courseType: string;
    isActive: boolean;
  }[];
};

const badgeColors = {
  "Visits & Rx": "bg-blue-100 text-blue-900 dark:bg-blue-950 dark:text-blue-200",
  Labs: "bg-teal-100 text-teal-900 dark:bg-teal-950 dark:text-teal-200",
  Scans: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  Other: "bg-muted text-foreground",
};

function ClinicalChips({ labels }: { labels: string[] }) {
  return <div className="flex flex-wrap gap-1.5">
    {labels.map((label) => <span key={label} className="rounded-lg bg-muted px-2 py-1 text-xs break-words">{label}</span>)}
  </div>;
}

// Keep prescribed medicines together inside the visit that generated them.
function VisitMedicines({ medicines }: { medicines: NonNullable<TimelineRecord["medicines"]> }) {
  return <details className="rounded-lg border px-3 py-2 text-sm">
    <summary className="cursor-pointer font-semibold">Medicines ({medicines.length})</summary>
    <ul className="mt-2 divide-y">
      {medicines.map((medicine) => <li key={medicine.id} className="py-2">
        <p className="font-medium">{medicine.name}</p>
        <p className="text-xs text-muted-foreground">
          {[medicine.dosage, medicine.frequency, medicine.courseType.replaceAll("_", " "), medicine.isActive ? "Active" : "Inactive"]
            .filter(Boolean).join(" · ")}
        </p>
      </li>)}
    </ul>
  </details>;
}

export function MemberRecordCard({ record, canWrite, reload, navigation, highlighted, owned = false, hasLocalRecord = false }: {
  record: TimelineRecord;
  navigation: ReportNavigation;
  highlighted: boolean;
  canWrite: boolean;
  reload: () => void;
  owned?: boolean;
  hasLocalRecord?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(record.title);
  const [busy, setBusy] = useState(false);
  const parsedAudit = extractionMetaSchema.safeParse(record.extractionMeta);
  const extractionMeta = parsedAudit.success ? parsedAudit.data : null;
  const category = timelineCategory(record);
  const data = readStructuredData(record.structuredData);
  const diagnostic = category === "Scans" ? readDiagnosticDetails(record) : null;
  const reportType = typeof data.reportType === "string" ? data.reportType : diagnostic?.reportType;
  const recordType = reportType || (category === "Labs" ? "Lab Report" :
    record.tags.includes("outpatient_consultation") ? "OPD Visit" :
    record.tags.includes("medical_report_attachment") ? "Medical Report" :
    RECORD_TYPE_LABELS[record.type] ?? record.type);
  const doctor = record.doctorName || record.doctor_name;
  const facility = record.facilityName || record.hospital_name || (typeof data.labName === "string" ? data.labName : "");
  const impression = typeof data.impression === "string" ? data.impression : diagnostic?.impression;
  const findings = readClinicalList(data.keyFindings ?? diagnostic?.keyFindings);
  const tests = readClinicalList(data.testsAdvised);
  const { completedTests, linkedTests } = readTestChecklist(data);
  const instructions = readClinicalList(data.instructions);
  const panels = readClinicalList(data.panelNames);
  const hasLabSummary = category === "Labs" && typeof data.markerCount === "number";
  const headline = category === "Scans" ? impression || record.diagnosis : category === "Labs" ? facility : record.diagnosis;
  const endpoint = `/api/members/${encodeURIComponent(record.member_id)}/records/${encodeURIComponent(record.id)}`;

  async function changeRecord(method: "PATCH" | "DELETE") {
    if (!canWrite || busy) return;
    if (method === "DELETE" && !window.confirm(record.fileUrl ? "Delete this medical record? The original file is removed if no other records use it." : "Delete this medical record?")) return;
    setBusy(true);
    try {
      const response = await fetch(endpoint, {
        method,
        ...(method === "PATCH" ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title }) } : {}),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Couldn't update this record.");
      if (owned) {
        // Keep the owner's existing local timeline cache aligned with server changes.
        try {
          await db.records.update(record.id, method === "DELETE" ? { is_deleted: true } : { title });
        } catch (error) {
          console.error("Local record cache update failed:", error);
        }
      }
      setEditing(false);
      toast.success(method === "DELETE" ? "Record deleted" : "Record updated");
      reload();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't update this record.");
    } finally {
      setBusy(false);
    }
  }

  return <article id={`record-${record.id}`} className={`space-y-3 rounded-2xl border bg-card p-4 break-words ${highlighted ? "ring-2 ring-primary" : ""}`}>
    <div className="flex flex-wrap items-center gap-2">
      <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${badgeColors[category]}`}>{recordType}</span>
      <SpecialtyBadge specialty={record.specialty} />
      <time className="ml-auto text-xs text-muted-foreground">{recordDate(record)}</time>
    </div>
    <div className="space-y-1">
      <h3 className="whitespace-pre-wrap text-base font-bold">{headline || record.title}</h3>
      {headline && record.title !== headline && <p className="text-sm text-muted-foreground">{record.title}</p>}
      {(doctor || (facility && facility !== headline)) && <p className="text-sm">
        {[doctor, facility !== headline && facility].filter(Boolean).join(" · ")}
      </p>}
    </div>
    {category === "Visits & Rx" && <>
      {tests.length > 0 && <div className="space-y-1">
        <h4 className="text-sm font-semibold">Tests Advised</h4>
        <div className="flex flex-wrap gap-1.5">
          {tests.map((name) => <AdvisedTestBadge key={name} name={name} completed={completedTests.includes(name)}
            link={linkedTests[name]} navigation={navigation} />)}
        </div>
      </div>}
      {instructions.length > 0 && <div className="text-sm">
        <h4 className="font-semibold">Instructions</h4>
        <p className="whitespace-pre-wrap">{instructions.join("\n")}</p>
      </div>}
      {!!record.medicines?.length && <VisitMedicines medicines={record.medicines} />}
    </>}
    {hasLabSummary && <div className="space-y-2">
      <p className="text-sm font-medium">{String(data.markerCount)} markers • {typeof data.flaggedCount === "number" ? data.flaggedCount : 0} flagged</p>
      <ClinicalChips labels={panels} />
    </div>}
    {category === "Scans" && findings.length > 0 && <details className="text-sm">
      <summary className="cursor-pointer font-semibold">Key Findings ({findings.length})</summary>
      <ul className="mt-2 list-disc space-y-1 pl-5">{findings.map((finding) => <li key={finding}>{finding}</li>)}</ul>
    </details>}
    {record.notes && !diagnostic && !impression && !findings.length && (category === "Labs" ? (
      <details className="text-sm"><summary className="cursor-pointer font-medium">Report details</summary>
        <div className="pt-2"><ReportNotes notes={record.notes} /></div>
      </details>
    ) : <p className="whitespace-pre-wrap text-sm">{record.notes}</p>)}
    {/* Original file viewing is available to every member access role. */}
    {record.fileUrl && <div className="flex flex-wrap items-center gap-2">
      <a href={`${endpoint}?original=1`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 text-sm font-semibold text-primary"><ExternalLink className="h-4 w-4" /> View Original File</a>
      {extractionMeta?.status === "partial" && extractionMeta.failedPages.length > 0 && <>
        <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-200">⚠️ Partial read: Pages {extractionMeta.failedPages.join(", ")} not extracted</span>
        {canWrite && record.fileMimeType === "application/pdf" && <RetryMissingPagesDialog record={record} previousMeta={extractionMeta} disabled={busy} owned={owned} reload={reload} />}
      </>}
      {extractionMeta?.status === "complete" && <span className="text-xs text-muted-foreground">✓ All {extractionMeta.totalPages} pages read</span>}
      {!!extractionMeta?.noMedicalDataPages.length && <span className="text-xs text-muted-foreground">No medical data on Pages {extractionMeta.noMedicalDataPages.join(", ")}</span>}
    </div>}
    {record.image_urls.filter((url) => /^https?:\/\/|^data:(?:image\/|application\/pdf;)/i.test(url)).map((url, index) => (
      <a key={index} href={url} download={`report-${index + 1}`} target="_blank" rel="noopener noreferrer" className="block text-sm font-medium text-primary underline">Report attachment {index + 1}</a>
    ))}
    {hasLocalRecord && !record.fileUrl && !diagnostic && <Link href={`/records/${record.id}`} className="block text-sm font-medium text-primary underline">Read full record</Link>}
    {canWrite && (editing ? <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void changeRecord("PATCH"); }}>
      <Input aria-label="Record title" maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} required />
      <div className="flex gap-2"><Button size="sm" type="submit" disabled={busy}>Save title</Button><Button size="sm" type="button" variant="outline" disabled={busy} onClick={() => setEditing(false)}>Cancel</Button></div>
    </form> : <div className="flex gap-2">
      <Button size="sm" variant="outline" disabled={busy} onClick={() => { setTitle(record.title); setEditing(true); }}>Edit title</Button>
      <Button size="sm" variant="ghost" className="text-destructive" disabled={busy} onClick={() => changeRecord("DELETE")}>Delete record</Button>
    </div>)}
  </article>;
}
