"use client";

import { useState } from "react";
import { Loader2, RotateCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { db } from "@/lib/db/dexie";
import { useLocale } from "@/lib/i18n/use-locale";
import { createReviewedBiomarker, isValidReportDate, reviewedLabReportSchema, type ReviewedBiomarker } from "@/lib/lab/review";
import { normalizeBiomarkerName } from "@/lib/lab/normalize";
import type { DuplicateMode } from "@/lib/lab/overlap";
import { DIAGNOSTIC_REPORT_TYPES, diagnosticReportSchema } from "@/app/api/lab-insights/diagnostic/diagnostic-report";
import { mergeRetriedExtractionMeta, type ExtractionMeta, type PageFailureReason } from "@/app/api/lab-insights/extraction-meta";
import { createDiagnosticReview, DiagnosticSectionsReview, type ReviewedDiagnosticSection } from "../../lab-insights/diagnostic-report-upload";
import { aggregateReportPages, buildExtractionMeta, extractPreparedReportPages } from "../../lab-insights/report-page-extraction";
import { prepareCombinedReportPages, type PreparedReportPage } from "../../lab-insights/render-report-pages";
import type { MemberHealthRecord } from "../use-member-access";

interface RetryReview {
  source: MemberHealthRecord;
  previousMeta: ExtractionMeta;
  extractionMeta: ExtractionMeta;
  reportDate: string;
  labName: string;
  patientName: string;
  markers: ReviewedBiomarker[];
  diagnosticSections: ReviewedDiagnosticSection[];
}

async function downloadSavedPdf(endpoint: string, fileName: string) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 65_000);
  try {
    const response = await fetch(`${endpoint}/file`, { cache: "no-store", signal: controller.signal });
    if (!response.ok) {
      const result = await response.json().catch(() => null);
      throw new Error(result?.error || "Couldn't download the saved PDF.");
    }
    return new File([await response.blob()], fileName, { type: "application/pdf" });
  } catch (error) {
    if (controller.signal.aborted) throw new Error("Downloading the saved PDF timed out. Please try again.");
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export function RetryMissingPagesDialog({ record, previousMeta, owned, disabled, reload }: {
  record: MemberHealthRecord;
  previousMeta: ExtractionMeta;
  owned: boolean;
  disabled: boolean;
  reload: () => void;
}) {
  const { locale } = useLocale();
  const [open, setOpen] = useState(false);
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [requiresReload, setRequiresReload] = useState(false);
  const [review, setReview] = useState<RetryReview | null>(null);
  const [mode, setMode] = useState<DuplicateMode>("update");
  const endpoint = `/api/members/${encodeURIComponent(record.member_id)}/records/${encodeURIComponent(record.id)}`;
  const busy = reading || saving;

  // Fetch through the authorized same-origin stream and prepare only missing pages.
  async function retryMissingPages() {
    if (busy || !record.fileUrl || previousMeta.status !== "partial" || !previousMeta.failedPages.length) return;
    setReading(true);
    setError("");
    setReview(null);
    setRequiresReload(false);
    setProgress("Downloading the saved PDF…");
    try {
      const file = await downloadSavedPdf(endpoint, record.fileName || "report.pdf");
      const pages: PreparedReportPage[] = [];
      const failureReasons: Record<string, PageFailureReason> = {};
      await prepareCombinedReportPages(file, async (page) => { pages.push(page); },
        (pageNum, totalPages) => setProgress(`Preparing page ${pageNum} of ${totalPages}…`),
        (pageNum, reason) => { failureReasons[pageNum] = reason; },
        previousMeta.failedPages, previousMeta.totalPages);
      const results = await extractPreparedReportPages(pages, previousMeta.totalPages, record.member_id, locale, failureReasons,
        (_current, _total, label) => setProgress(label));
      const retryMeta = buildExtractionMeta(previousMeta.totalPages, results, failureReasons);
      const extractionMeta = mergeRetriedExtractionMeta(previousMeta, retryMeta);
      const aggregated = aggregateReportPages(results);
      // A continuation can use the saved examination type and date when the PDF page omits them.
      const savedDate = record.visit_date?.slice(0, 10) ?? "";
      let savedDiagnosticType: (typeof DIAGNOSTIC_REPORT_TYPES)[number] | undefined;
      if (record.tags.includes("diagnostic_report")) {
        try {
          const details = JSON.parse(record.notes ?? "");
          savedDiagnosticType = DIAGNOSTIC_REPORT_TYPES.find((type) => type === details.reportType);
        } catch { /* The reviewer can select the type when older notes cannot be parsed. */ }
      }
      setReview({
        source: record, previousMeta, extractionMeta,
        reportDate: aggregated.report_date || (isValidReportDate(savedDate) ? savedDate : ""),
        labName: aggregated.lab_name || (record.type === "lab_report" ? record.hospital_name ?? "" : ""),
        patientName: aggregated.patient_name || "",
        markers: aggregated.markers.map((marker) => createReviewedBiomarker(marker)),
        diagnosticSections: aggregated.diagnosticSections.map((section) => createDiagnosticReview({
          ...section,
          reportType: section.reportType ?? (section.continuesPreviousPage ? savedDiagnosticType ?? null : null),
          reportDate: section.reportDate ?? (section.continuesPreviousPage && isValidReportDate(savedDate) ? savedDate : null),
        })),
      });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Couldn't retry the missing pages.");
    } finally {
      setReading(false);
      setProgress("");
    }
  }

  function changeOpen(nextOpen: boolean) {
    if (busy) return;
    setOpen(nextOpen);
    if (nextOpen) {
      setMode("update");
      void retryMissingPages();
    }
  }

  function updateMarker(index: number, field: "canonicalName" | "result" | "unit", value: string) {
    setReview((previous) => previous ? {
      ...previous,
      markers: previous.markers.map((marker, position) => position === index ? {
        ...marker, [field]: value, status: null, explanation: "", advice: "",
      } : marker),
    } : previous);
  }

  // Save only reviewed recovered findings, together with the original page audit.
  async function saveRecoveredPages() {
    if (!review || busy || requiresReload) return;
    setError("");
    const lab = review.markers.length ? reviewedLabReportSchema.safeParse({
      reportDate: review.reportDate, labName: review.labName, markers: review.markers,
      patientName: review.patientName, summary: "", patientSummary: "", urgentAttention: [],
    }) : null;
    if (lab && !lab.success) {
      setError("Enter a valid report date and check each lab marker name and result.");
      return;
    }
    const diagnosticSections = [];
    for (const section of review.diagnosticSections) {
      const parsed = diagnosticReportSchema.safeParse({
        ...section, keyFindings: section.findingsText.split("\n").map((line) => line.trim()).filter(Boolean),
      });
      if (!parsed.success) {
        setError("Check each diagnostic report date and findings before saving.");
        return;
      }
      diagnosticSections.push(parsed.data);
    }
    setSaving(true);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 65_000);
    try {
      const response = await fetch(`${endpoint}/retry-pages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          fileUrl: review.source.fileUrl, fileKey: review.source.fileKey ?? null,
          previousMeta: review.previousMeta, extractionMeta: review.extractionMeta,
          report: lab?.data, diagnosticSections, mode,
        }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) {
        if (response.status === 409) setRequiresReload(true);
        throw new Error(result?.error || "Couldn't save recovered pages. Please try again.");
      }
      if (owned) {
        // Keep existing owner cache entries in sync without creating shared local records.
        try {
          for (const saved of result.records as MemberHealthRecord[]) {
            const cached = await db.records.get(saved.id);
            if (cached) await db.records.put({ ...cached, ...saved });
          }
        } catch (failure) {
          console.warn("Couldn't refresh local report cache:", failure);
        }
      }
      const remaining = result.extractionMeta.failedPages as number[];
      toast.success(remaining.length ? `Retry saved. Pages ${remaining.join(", ")} are still missing.` : "Recovered pages saved. All pages read.");
      setOpen(false);
      reload();
    } catch (failure) {
      if (controller.signal.aborted) {
        setRequiresReload(true);
        setError("Saving timed out. Reload the Timeline to check whether the recovered pages were saved.");
      } else {
        setError(failure instanceof Error ? failure.message : "Couldn't save recovered pages.");
      }
    } finally {
      clearTimeout(timeout);
      setSaving(false);
    }
  }

  return <Dialog open={open} onOpenChange={changeOpen}>
    <DialogTrigger render={<Button variant="outline" size="sm" className="h-auto min-h-10 whitespace-normal border-amber-400 text-amber-900 dark:text-amber-200" disabled={disabled} />}>
      <RotateCw className="h-4 w-4 shrink-0" /> Retry Missing Pages ({previousMeta.failedPages.join(", ")})
    </DialogTrigger>
    <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl">
      <DialogHeader><DialogTitle>Retry Missing Pages</DialogTitle></DialogHeader>
      <p className="text-sm text-muted-foreground">{record.title} · Pages {previousMeta.failedPages.join(", ")}</p>
      {reading && <p role="status" className="flex items-center gap-2 rounded-lg bg-muted p-3 text-sm"><Loader2 className="h-4 w-4 shrink-0 animate-spin" /> {progress}</p>}
      {review && <div className="space-y-4">
        <div className="space-y-2 rounded-lg border p-3 text-sm">
          <p className="font-semibold">Review recovered pages</p>
          <p>{review.extractionMeta.extractedPages.length - review.previousMeta.extractedPages.length} pages with newly extracted findings.</p>
          {review.extractionMeta.noMedicalDataPages.some((page) => review.previousMeta.failedPages.includes(page)) && <p className="text-muted-foreground">No medical data on pages {review.extractionMeta.noMedicalDataPages.filter((page) => review.previousMeta.failedPages.includes(page)).join(", ")}.</p>}
          {review.extractionMeta.failedPages.length ? <div className="text-amber-800 dark:text-amber-200">
            <p>Still missing pages {review.extractionMeta.failedPages.join(", ")}.</p>
            <ul className="list-disc pl-5 text-xs">{review.extractionMeta.failedPages.map((page) => <li key={page}>Page {page} — {review.extractionMeta.failedPageReasons?.[page]}</li>)}</ul>
          </div> : <p className="font-medium text-emerald-700 dark:text-emerald-300">All {review.extractionMeta.totalPages} pages read.</p>}
        </div>
        {review.markers.length > 0 && <fieldset disabled={saving || requiresReload} className="space-y-3">
          <h3 className="text-sm font-semibold">Lab Markers Found ({review.markers.length})</h3>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="space-y-1 text-sm font-medium">Report date<Input type="date" value={review.reportDate} onChange={(event) => setReview({ ...review, reportDate: event.target.value })} /></label>
            <label className="space-y-1 text-sm font-medium">Lab name<Input value={review.labName} onChange={(event) => setReview({ ...review, labName: event.target.value })} /></label>
          </div>
          {review.markers.map((marker, index) => <div key={index} className="space-y-2 rounded-lg border p-3">
            <p className="text-xs text-muted-foreground">Printed result · {marker.originalName}</p>
            <label className="block space-y-1 text-xs font-medium">Canonical name<Input value={marker.canonicalName} onChange={(event) => updateMarker(index, "canonicalName", event.target.value)} onBlur={(event) => {
              const normalized = normalizeBiomarkerName(event.target.value);
              if (normalized !== event.target.value) updateMarker(index, "canonicalName", normalized);
            }} /></label>
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1 text-xs font-medium">Result<Input value={marker.result} onChange={(event) => updateMarker(index, "result", event.target.value)} /></label>
              <label className="space-y-1 text-xs font-medium">Unit<Input value={marker.unit} onChange={(event) => updateMarker(index, "unit", event.target.value)} /></label>
            </div>
            {marker.normalRange && <p className="text-xs text-muted-foreground">Reference range {marker.normalRange}</p>}
          </div>)}
          <label className="block space-y-1 text-sm font-medium">Same-day lab results
            <select className="w-full rounded-md border bg-background p-2 text-sm" value={mode} onChange={(event) => setMode(event.target.value as DuplicateMode)}>
              <option value="update">Update existing &amp; add new</option>
              <option value="skip">Keep existing values &amp; add new</option>
            </select>
          </label>
        </fieldset>}
        <DiagnosticSectionsReview sections={review.diagnosticSections} locked={saving || requiresReload} onChange={(sections) => setReview({ ...review, diagnosticSections: sections })} />
        {!review.markers.length && !review.diagnosticSections.length && <p className="text-sm text-muted-foreground">No additional findings to save. You can still update the page audit.</p>}
      </div>}
      {error && <p role="alert" className="rounded-lg border border-destructive/30 p-3 text-sm text-destructive">{error}</p>}
      {!reading && <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" disabled={saving} onClick={() => changeOpen(false)}>Cancel</Button>
        {requiresReload ? <Button onClick={reload}>Reload Timeline</Button> : review ? <Button disabled={saving} onClick={saveRecoveredPages}>
          {saving && <Loader2 className="h-4 w-4 animate-spin" />} {saving ? "Saving…" : "Save recovered pages"}
        </Button> : <Button onClick={retryMissingPages}>Try again</Button>}
      </div>}
    </DialogContent>
  </Dialog>;
}
