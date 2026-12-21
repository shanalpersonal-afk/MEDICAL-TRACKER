"use client";

import { useState } from "react";
import Link from "next/link";
import { ExternalLink, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { RECORD_TYPE_LABELS } from "@/constants/config";
import type { MemberHealthRecord } from "../use-member-access";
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

function readDiagnosticDetails(record: MemberHealthRecord): { reportType: string; keyFindings: string[]; impression: string } | null {
  if (!record.tags.includes("diagnostic_report")) return null;
  try {
    const details = JSON.parse(record.notes || "");
    if (details._type !== "diagnostic_report_v1") return null;
    return {
      reportType: typeof details.reportType === "string" ? details.reportType : record.title,
      keyFindings: Array.isArray(details.keyFindings) ? details.keyFindings.filter((finding: unknown): finding is string => typeof finding === "string") : [],
      impression: typeof details.impression === "string" ? details.impression : "",
    };
  } catch {
    return null;
  }
}

export function MemberRecordCard({ record, canWrite, reload, owned = false, hasLocalRecord = false }: {
  record: MemberHealthRecord;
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
  const diagnostic = readDiagnosticDetails(record);
  const recordType = diagnostic?.reportType ?? (record.tags.includes("medical_report_attachment") ? "Medical Report" : record.type === "lab_report" ? "Lab Report" : record.type === "prescription" ? "Prescription" : RECORD_TYPE_LABELS[record.type] ?? record.type);
  let summary = record.type === "prescription" ? record.notes : null;
  if (record.type === "lab_report" && record.notes) {
    try {
      const lab = JSON.parse(record.notes);
      if (lab._type === "lab_analysis_v1" && typeof lab.summary === "string") summary = lab.summary;
    } catch { /* Legacy lab records may contain plain text. */ }
  }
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

  return <article id={`record-${record.id}`} className="rounded-xl border bg-card p-4 space-y-3">
    <div className="flex items-start gap-3">
      <FileText className="mt-1 h-5 w-5 shrink-0 text-primary" />
      <div className="min-w-0 flex-1 space-y-1">
        <span className="inline-block rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">{recordType}</span>
        <h3 className="font-semibold text-sm break-words">{record.title}</h3>
        <p className="text-xs text-muted-foreground">{record.visit_date || record.created_at.slice(0, 10)}{record.hospital_name ? ` · ${record.hospital_name}` : ""}</p>
      </div>
    </div>
    {record.doctor_name && <p className="text-sm">Doctor · {record.doctor_name}</p>}
    {diagnostic ? <>
      {diagnostic.keyFindings.length > 0 && <div className="space-y-1"><h4 className="text-sm font-medium">Key findings</h4><ul className="list-disc pl-5 text-sm space-y-1">{diagnostic.keyFindings.map((finding, index) => <li key={index}>{finding}</li>)}</ul></div>}
      {diagnostic.impression && <div className="space-y-1"><h4 className="text-sm font-medium">Impression</h4><p className="whitespace-pre-wrap text-sm">{diagnostic.impression}</p></div>}
    </> : <>
      {record.diagnosis && <p className="whitespace-pre-wrap text-sm">{record.diagnosis}</p>}
      {summary && <p className="whitespace-pre-wrap text-sm">{summary}</p>}
      {record.notes && record.notes !== summary && <details className="text-sm"><summary className="cursor-pointer font-medium">Report details</summary><div className="pt-2"><ReportNotes notes={record.notes} /></div></details>}
    </>}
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
