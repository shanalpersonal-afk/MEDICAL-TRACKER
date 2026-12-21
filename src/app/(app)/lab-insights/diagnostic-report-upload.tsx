"use client";

import { useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { FileText, Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { handleQuotaError } from "@/lib/ai/quota-client";
import { DIAGNOSTIC_REPORT_TYPES, diagnosticReportSchema, type DiagnosticReport, type ExtractedDiagnosticReport } from "@/app/api/lab-insights/diagnostic/diagnostic-report";
import type { UploadedMedicalFile } from "@/app/api/uploadthing/medical-file";
import type { AccessibleMember } from "../family/use-member-access";
import { compressDataUrl, uploadOriginalMedicalFile, validateMedicalFile } from "./upload-original-file";

type Review = Omit<DiagnosticReport, "keyFindings"> & { findingsText: string };

export function DiagnosticReportUpload({ members, memberId, onMemberChange, onBusyChange }: {
  members: Pick<AccessibleMember, "id" | "name" | "isShared">[];
  memberId: string;
  onMemberChange: (id: string) => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [recordId, setRecordId] = useState("");
  const [review, setReview] = useState<Review | null>(null);
  const [attachment, setAttachment] = useState<UploadedMedicalFile | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [progress, setProgress] = useState("");

  function resetDiagnosticReview() {
    setFile(null);
    setReview(null);
    setAttachment(null);
    setSaved(false);
    setRecordId("");
  }

  async function extractDiagnosticPage(dataUrl: string): Promise<ExtractedDiagnosticReport> {
    const image = await compressDataUrl(dataUrl, 1800, 0.85);
    const response = await fetch("/api/lab-insights/diagnostic", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ memberId, image }),
    });
    const result = await response.json();
    if (!response.ok) {
      handleQuotaError(result);
      throw new Error(result.error || "Couldn't read this diagnostic report.");
    }
    return result;
  }

  // Read all rendered diagnostic pages and combine their printed findings for review.
  async function readDiagnosticReport(original: File) {
    if (!memberId || busy) return;
    setBusy(true);
    onBusyChange(true);
    resetDiagnosticReview();
    try {
      validateMedicalFile(original);
      const images: string[] = [];
      if (original.type === "application/pdf" || /\.pdf$/i.test(original.name)) {
        setProgress("Preparing PDF pages…");
        const { streamPdfPages, MAX_PDF_PAGES } = await import("@/lib/pdf/extract-pages");
        await streamPdfPages(original, (page) => { images.push(page.dataUrl); });
        if (images.length >= MAX_PDF_PAGES) toast.info(`Reading up to ${MAX_PDF_PAGES} pages. Review the original for additional findings.`);
      } else {
        images.push(await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(new Error("Couldn't open the image."));
          reader.readAsDataURL(original);
        }));
      }
      if (!images.length) throw new Error("No readable report pages were found.");

      const pages: ExtractedDiagnosticReport[] = [];
      for (const [index, image] of images.entries()) {
        setProgress(`Reading page ${index + 1} of ${images.length}…`);
        pages.push(await extractDiagnosticPage(image));
      }
      const keyFindings = Array.from(new Set(pages.flatMap((page) => page.keyFindings)));
      const impressions = Array.from(new Set(pages.flatMap((page) => page.impression ? [page.impression] : [])));
      setReview({
        reportType: pages.find((page) => page.reportType && page.reportType !== "Other diagnostic report")?.reportType ?? "Other diagnostic report",
        reportDate: pages.find((page) => page.reportDate)?.reportDate ?? "",
        facilityName: pages.find((page) => page.facilityName)?.facilityName ?? "",
        findingsText: keyFindings.join("\n"),
        impression: impressions.join("\n"),
      });
      setFile(original);
      setRecordId(crypto.randomUUID());
      if (!keyFindings.length && !impressions.length) toast.info("No written findings were extracted. Enter the report details manually.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't read the report.");
    } finally {
      setBusy(false);
      onBusyChange(false);
      setProgress("");
    }
  }

  async function saveDiagnosticReport(event: FormEvent) {
    event.preventDefault();
    if (!memberId || !file || !review || !recordId || busy) return;
    const { findingsText, ...details } = review;
    const parsed = diagnosticReportSchema.safeParse({ ...details, keyFindings: findingsText.split("\n").map((line) => line.trim()).filter(Boolean) });
    if (!parsed.success) {
      toast.error("Check the report date and findings before saving.");
      return;
    }
    setBusy(true);
    onBusyChange(true);
    try {
      setProgress("Saving original file…");
      const original = attachment ?? await uploadOriginalMedicalFile(file, memberId, recordId);
      setAttachment(original);
      setProgress("Saving diagnostic report…");
      const response = await fetch("/api/lab-insights/diagnostic/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ memberId, healthRecordId: recordId, report: parsed.data, attachment: original }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Couldn't save this report.");
      setSaved(true);
      toast.success("Diagnostic report saved");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't save this report.");
    } finally {
      setBusy(false);
      onBusyChange(false);
      setProgress("");
    }
  }

  return <Card>
    <CardContent className="space-y-4 py-4">
      <p className="text-sm text-muted-foreground">Upload a written ultrasound, ECG, echocardiogram, X-ray, CT or MRI report to extract its findings and impression.</p>
      <label className="block text-sm font-medium space-y-1">Upload for
        <select className="w-full rounded-xl border bg-background p-2.5 text-sm" value={memberId} disabled={busy || !!review} onChange={(event) => onMemberChange(event.target.value)}>
          <option value="">Select family member</option>
          {members.map((member) => <option key={member.id} value={member.id}>{member.name}{member.isShared ? " (Co-Manager)" : ""}</option>)}
        </select>
      </label>
      <input ref={input} type="file" accept="image/*,application/pdf" className="hidden" onChange={(event) => {
        const selected = event.target.files?.[0];
        event.target.value = "";
        if (selected) void readDiagnosticReport(selected);
      }} />
      {!review && <Button className="w-full min-h-11" disabled={!memberId || busy} onClick={() => input.current?.click()}><Upload className="h-4 w-4" /> Upload Diagnostic Report</Button>}
      {file && <p className="flex items-center gap-2 text-sm break-all"><FileText className="h-4 w-4 shrink-0 text-primary" /> {file.name}</p>}
      {busy && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> {progress}</p>}
      {review && !saved && <form onSubmit={saveDiagnosticReport} className="space-y-3">
        <h3 className="font-semibold">Review &amp; Edit</h3>
        <p className="text-xs text-muted-foreground">Check the extracted text against the original report before saving.</p>
        <fieldset disabled={busy} className="space-y-3">
          <label className="block text-sm font-medium space-y-1">Report type
            <select className="w-full rounded-xl border bg-background p-2.5" value={review.reportType} onChange={(event) => setReview({ ...review, reportType: event.target.value as DiagnosticReport["reportType"] })}>
              {DIAGNOSTIC_REPORT_TYPES.map((type) => <option key={type}>{type}</option>)}
            </select>
          </label>
          <label className="block text-sm font-medium space-y-1">Report date<Input required type="date" value={review.reportDate} onChange={(event) => setReview({ ...review, reportDate: event.target.value })} /></label>
          <label className="block text-sm font-medium space-y-1">Facility name<Input maxLength={300} value={review.facilityName} onChange={(event) => setReview({ ...review, facilityName: event.target.value })} /></label>
          <label className="block text-sm font-medium space-y-1">Key findings (one per line)<textarea className="w-full rounded-xl border bg-background p-2.5" rows={6} value={review.findingsText} onChange={(event) => setReview({ ...review, findingsText: event.target.value })} /></label>
          <label className="block text-sm font-medium space-y-1">Impression / conclusion<textarea className="w-full rounded-xl border bg-background p-2.5" rows={4} maxLength={10000} value={review.impression} onChange={(event) => setReview({ ...review, impression: event.target.value })} /></label>
          <div className="flex gap-2">
            <Button type="submit" className="flex-1" disabled={busy}>{attachment ? "Retry save" : "Save to Records"}</Button>
            <Button type="button" variant="outline" onClick={resetDiagnosticReview}>Cancel</Button>
          </div>
        </fieldset>
      </form>}
      {saved && <div className="space-y-3">
        <p role="status" className="text-sm font-medium text-primary">Diagnostic report saved to records.</p>
        <Link href={`/family/${encodeURIComponent(memberId)}`} className="block text-sm font-medium text-primary underline">View member records</Link>
        <Button variant="outline" className="w-full" onClick={resetDiagnosticReview}>Upload another report</Button>
      </div>}
    </CardContent>
  </Card>;
}
