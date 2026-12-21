"use client";

import { Suspense, useState, useRef, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db/dexie";
import {
  Upload,
  FileText,
  Loader2,
  CheckCircle2,
  ArrowDown,
  ArrowUp,
  ShieldAlert,
  Info,
  Save,
  Check,
  Sparkles,
  ArrowLeftRight,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { AppHeader } from "@/components/layout/app-header";
import { useLocale } from "@/lib/i18n/use-locale";
import { useMembers } from "@/hooks/use-members";
import { useHealthMetrics } from "@/hooks/use-health-metrics";
import { handleQuotaError } from "@/lib/ai/quota-client";
import { normalizeBiomarkerName, parseBiomarkerValue, splitBiomarkerResult } from "@/lib/lab/normalize";
import {
  createReviewedBiomarker,
  getReviewReportDate,
  isValidReportDate,
  reviewedLabReportSchema,
  type ReviewedBiomarker,
} from "@/lib/lab/review";
import { toast } from "sonner";
import { TrendsAndAIInsights } from "./trends-and-ai-insights";
import { useAccessibleMembers } from "../family/use-member-access";
import type { UploadedMedicalFile } from "@/app/api/uploadthing/medical-file";
import { compressDataUrl, uploadOriginalMedicalFile, validateMedicalFile } from "./upload-original-file";
import { createDiagnosticReview, DiagnosticSectionsReview, type ReviewedDiagnosticSection } from "./diagnostic-report-upload";
import { prepareCombinedReportPages, type PreparedReportPage } from "./render-report-pages";
import type { ExtractionMeta, PageFailureReason } from "@/app/api/lab-insights/extraction-meta";
import type { DuplicateMode, ReportSaveSummary, SameDayCheck, SameDayDuplicates } from "@/lib/lab/overlap";
import { diagnosticReportSchema, type ExtractedDiagnosticReport } from "@/app/api/lab-insights/diagnostic/diagnostic-report";

/**
 * Extract vitals (BP, sugar, temperature, SpO2) from lab markers
 * and auto-save them to healthMetrics so the Vitals page shows them.
 */
async function autoSaveVitalsFromMarkers(
  markers: Pick<LabMarker, "name" | "value">[],
  memberId: string,
  reportDate: string,
  addMetric: (data: { member_id: string; type: "bp" | "sugar" | "temperature" | "spo2" | "weight"; value: Record<string, number>; recorded_at: string; notes?: string }) => Promise<string>
) {
  const saved: string[] = [];
  const recordedAt = new Date(reportDate || Date.now()).toISOString();

  // BP: look for systolic/diastolic or "blood pressure"
  const systolicMarker = markers.find((m) => /systolic|sys\s*bp/i.test(m.name));
  const diastolicMarker = markers.find((m) => /diastolic|dia\s*bp/i.test(m.name));
  const bpMarker = markers.find((m) => /blood\s*pressure|^bp$/i.test(m.name));

  if (systolicMarker && diastolicMarker) {
    const sys = parseFloat(systolicMarker.value);
    const dia = parseFloat(diastolicMarker.value);
    if (sys >= 60 && sys <= 250 && dia >= 40 && dia <= 150) {
      await addMetric({ member_id: memberId, type: "bp", value: { systolic: sys, diastolic: dia }, recorded_at: recordedAt, notes: "From lab report" });
      saved.push("BP");
    }
  } else if (bpMarker) {
    const bpMatch = bpMarker.value.match(/(\d+)\s*[\/\\]\s*(\d+)/);
    if (bpMatch) {
      const sys = parseInt(bpMatch[1]);
      const dia = parseInt(bpMatch[2]);
      if (sys >= 60 && sys <= 250 && dia >= 40 && dia <= 150) {
        await addMetric({ member_id: memberId, type: "bp", value: { systolic: sys, diastolic: dia }, recorded_at: recordedAt, notes: "From lab report" });
        saved.push("BP");
      }
    }
  }

  // Blood Sugar: fasting, random, post-prandial, glucose, HbA1c (convert)
  const sugarMarker = markers.find((m) =>
    /glucose|blood\s*sugar|fasting.*sugar|random.*sugar|fbs|rbs|ppbs|post.*prandial/i.test(m.name) &&
    !/hba1c|glycated/i.test(m.name)
  );
  if (sugarMarker) {
    const val = parseFloat(sugarMarker.value);
    if (val >= 30 && val <= 500) {
      await addMetric({ member_id: memberId, type: "sugar", value: { level: val }, recorded_at: recordedAt, notes: `From lab report (${sugarMarker.name})` });
      saved.push("Sugar");
    }
  }

  // Temperature
  const tempMarker = markers.find((m) => /temperature|temp|body\s*temp/i.test(m.name));
  if (tempMarker) {
    let val = parseFloat(tempMarker.value);
    // Convert Celsius to Fahrenheit if needed
    if (val >= 30 && val <= 45) val = val * 9 / 5 + 32;
    if (val >= 90 && val <= 110) {
      await addMetric({ member_id: memberId, type: "temperature", value: { temp: Math.round(val * 10) / 10 }, recorded_at: recordedAt, notes: "From lab report" });
      saved.push("Temperature");
    }
  }

  // SpO2
  const spo2Marker = markers.find((m) => /spo2|oxygen\s*sat|o2\s*sat|pulse\s*ox/i.test(m.name));
  if (spo2Marker) {
    const val = parseFloat(spo2Marker.value);
    if (val >= 70 && val <= 100) {
      await addMetric({ member_id: memberId, type: "spo2", value: { level: val }, recorded_at: recordedAt, notes: "From lab report" });
      saved.push("SpO2");
    }
  }

  // Weight
  const weightMarker = markers.find((m) => /^weight$|body\s*weight/i.test(m.name));
  if (weightMarker) {
    const val = parseFloat(weightMarker.value);
    if (val >= 1 && val <= 300) {
      await addMetric({ member_id: memberId, type: "weight", value: { weight: val }, recorded_at: recordedAt, notes: "From lab report" });
      saved.push("Weight");
    }
  }

  return saved;
}

interface LabMarker {
  name: string;
  value: string;
  unit?: string | null;
  refLow?: number | null;
  refHigh?: number | null;
  normal_range: string;
  status: "normal" | "low" | "high" | "critical";
  explanation: string;
  advice: string;
}

interface LabInsight {
  patient_name?: string;
  report_date?: string;
  lab_name?: string;
  markers: LabMarker[];
  diagnosticSections: ExtractedDiagnosticReport[];
  summary: string;
  /** AI-generated warm doctor-explaining-to-patient paragraph (4-6 sentences).
   *  This is the headline insight the patient reads first — reads like a
   *  doctor explaining results across the table, not a transcript. */
  patient_summary?: string;
  urgent_attention?: string[];
}

type SourcedReviewedBiomarker = ReviewedBiomarker & { sourceKey: string };

type PageExtractionResult = { pageNum: number; data: LabInsight };
type SourcedDiagnosticReport = ExtractedDiagnosticReport & { sourceKeys: string[]; reviewId?: string };
type AggregatedLabInsight = LabInsight & { diagnosticSections: SourcedDiagnosticReport[] };

function canonicalMarkerText(text: string) {
  return String(text || "").toLowerCase().replace(/[\s().,/\\-]+/g, "").trim();
}

function extractedMarkerKey(marker: LabMarker) {
  return `${canonicalMarkerText(marker.name)}|${String(marker.value).trim().toLowerCase()}|${marker.unit || ""}`;
}

function isQualitativeRow(marker: LabMarker) {
  const range = String(marker.normal_range ?? "").trim();
  const { result } = splitBiomarkerResult(String(marker.value ?? ""), marker.unit);
  return (range === "" || range === "-" || range === "—") && marker.status === "normal" && parseBiomarkerValue(result).value === null;
}

function reviewMarkerKey(marker: LabMarker) {
  return isQualitativeRow(marker) ? canonicalMarkerText(marker.name) : extractedMarkerKey(marker);
}

const LAB_REQUEST_TIMEOUT_MS = 35_000;
const REPORT_EXTRACTION_TIMEOUT_MS = 65_000;
const REPORT_REQUEST_DELAY_MS = 3_500;
const REPORT_RETRY_DELAY_MS = 2_000;
const REPORT_RATE_LIMIT_RETRY_DELAY_MS = 8_000;
const TEXT_PAGES_PER_BATCH = 4;

function createReportPageBatches(pages: PreparedReportPage[]) {
  const orderedPages = [...pages].sort((a, b) => a.pageNum - b.pageNum);
  const batches: PreparedReportPage[][] = [];
  for (const page of orderedPages) {
    const previousBatch = batches[batches.length - 1];
    // Group text-rich pages into batches; send each scanned image on its own.
    if (page.kind === "text" && previousBatch?.[0].kind === "text" && previousBatch.length < TEXT_PAGES_PER_BATCH) {
      previousBatch.push(page);
    } else {
      batches.push([page]);
    }
  }
  return batches;
}

function createReportPagePayload(pages: PreparedReportPage[]) {
  const pagesText = pages.flatMap((page) =>
    page.kind === "text" ? [{ pageNumber: page.pageNum, text: page.text }] : []);
  if (pagesText.length) return { pagesText };
  return {
    images: pages.flatMap((page) =>
      page.kind === "image" ? [{ pageNumber: page.pageNum, dataUrl: page.dataUrl }] : []),
  };
}

function waitForReportRequestDelay(delayMs: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, delayMs));
}

// Allow each attempt its own deadline, including time for the server response.
// A rate-limited batch gets one retry after eight seconds.
async function extractReportPagesWithRetry(pages: PreparedReportPage[], memberId: string, locale: string) {
  const extracted: PageExtractionResult[] = [];
  let pending = pages;
  let reason: PageFailureReason = "Request failed";
  let stop = false;
  for (let attempt = 0; attempt < 2 && pending.length; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REPORT_EXTRACTION_TIMEOUT_MS);
    let retryDelay = REPORT_RETRY_DELAY_MS;
    try {
      const response = await fetch("/api/lab-insights", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...createReportPagePayload(pending), memberId, locale }),
        signal: controller.signal,
      });
      if (response.status === 408 || response.status === 504) {
        reason = "Request timed out";
        break;
      }
      if (response.ok) {
        const data = await response.json();
        for (const result of data.pages ?? []) {
          if (pending.some((page) => page.pageNum === result.pageNum) && Array.isArray(result.data?.markers) && Array.isArray(result.data?.diagnosticSections)) {
            extracted.push(result);
            pending = pending.filter((page) => page.pageNum !== result.pageNum);
          }
        }
      } else {
        if (response.status === 429) {
          retryDelay = REPORT_RATE_LIMIT_RETRY_DELAY_MS;
          const error = await response.json().catch(() => ({}));
          if (controller.signal.aborted) {
            reason = "Request timed out";
            break;
          }
          if (attempt === 1 && error.error === "QUOTA_EXCEEDED") {
            handleQuotaError(error);
          }
        }
        if (response.status === 401 || response.status === 403) {
          stop = true;
          break;
        }
        if (response.status !== 429 && response.status < 500) break;
      }
    } catch (error) {
      if (controller.signal.aborted) {
        reason = "Request timed out";
        break;
      }
      console.warn("Report page request failed:", error);
    } finally {
      clearTimeout(timeout);
    }

    // Retry only the missing pages; a failed retry advances to the next batch.
    if (!pending.length || attempt === 1) break;
    await waitForReportRequestDelay(retryDelay);
  }
  const failedPageReasons = Object.fromEntries(pending.map((page) => [page.pageNum, reason]));
  return { extracted, failedPageReasons, stop };
}

function buildExtractionMeta(totalPages: number, results: PageExtractionResult[], failureReasons: Record<string, PageFailureReason>): ExtractionMeta {
  const extractedPages: number[] = [];
  const noMedicalDataPages: number[] = [];
  const failedPages: number[] = [];
  const byPage = new Map(results.map((result) => [result.pageNum, result.data]));
  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    const page = byPage.get(pageNum);
    if (!page) failedPages.push(pageNum);
    else if (page.markers.length || page.diagnosticSections.length) extractedPages.push(pageNum);
    else noMedicalDataPages.push(pageNum);
  }
  // Keep the numeric failedPages contract and add reasons only for pages still missing.
  const failedPageReasons = Object.fromEntries(failedPages.map((page) => [page, failureReasons[page] ?? "Request not attempted"]));
  return {
    totalPages, extractedPages, noMedicalDataPages, failedPages,
    ...(failedPages.length ? { failedPageReasons } : {}),
    status: failedPages.length ? "partial" : "complete",
  };
}

function aggregateReportPages(results: PageExtractionResult[]): AggregatedLabInsight {
  const aggregated: AggregatedLabInsight = {
    markers: [],
    diagnosticSections: [],
    summary: "",
    urgent_attention: [],
  };
  // Dedup key = canonicalMarkerText(name) + "|" + canonicalMarkerText(value). Same marker with
  // same value across pages (summary + detail page) collapses into one.
  // Same marker with DIFFERENT values (rare — but happens with re-tests)
  // stays as separate entries. Canonical strips punctuation/whitespace so
  // "Haemoglobin (Hb)" and "Haemoglobin(Hb)" match.
  const markersByKey = new Map<string, LabMarker>();
  let previousPageSections: SourcedDiagnosticReport[] = [];

  const allResults = structuredClone(results);
  let previousPageNum = 0;

  // Sort by page number so markers appear in document order
  allResults.sort((a, b) => a.pageNum - b.pageNum);

  // Aggregate markers + metadata across pages. The per-page
  // patient_summary fields are intentionally discarded — a single page
  // can only see its own markers, so a CBC-page summary would miss the
  // dyslipidemia on the lipid page. We make one final holistic call
  // below that sees the FULL marker set.
  for (const result of allResults) {
    if (result.pageNum !== previousPageNum + 1) previousPageSections = [];
    previousPageNum = result.pageNum;
    const pageData = result.data;

    if (!aggregated.patient_name && pageData.patient_name) aggregated.patient_name = pageData.patient_name;
    if (pageData.markers?.length) {
      if (!aggregated.lab_name && pageData.lab_name) aggregated.lab_name = pageData.lab_name;
      if (!aggregated.report_date && pageData.report_date) aggregated.report_date = pageData.report_date;
    }

    // Merge matching diagnostic continuations across adjacent pages.
    // Separate examinations on the same page stay separate for review.
    const currentPageSections: SourcedDiagnosticReport[] = [];
    const matchedSections = new Set<SourcedDiagnosticReport>();
    for (const [index, extractedSection] of pageData.diagnosticSections.entries()) {
      const section = { ...extractedSection, sourceKeys: [`${result.pageNum}:${index}`] };
      const matchingSections = previousPageSections.filter((candidate) =>
        !matchedSections.has(candidate) &&
        (!candidate.reportType || !section.reportType || candidate.reportType === section.reportType) &&
        (!candidate.reportDate || !section.reportDate || candidate.reportDate === section.reportDate) &&
        (!candidate.facilityName || !section.facilityName || candidate.facilityName.toLowerCase() === section.facilityName.toLowerCase()));
      const previous = section.continuesPreviousPage && matchingSections.length === 1 ? matchingSections[0] : undefined;
      if (previous) {
        matchedSections.add(previous);
        previous.sourceKeys.push(...section.sourceKeys);
        previous.reportType ||= section.reportType;
        previous.reportDate ||= section.reportDate;
        previous.facilityName ||= section.facilityName;
        previous.keyFindings = [...new Set([...previous.keyFindings, ...section.keyFindings])];
        previous.impression = [...new Set([previous.impression, section.impression].filter(Boolean))].join("\n");
        currentPageSections.push(previous);
      } else {
        aggregated.diagnosticSections.push(section);
        currentPageSections.push(section);
      }
    }
    previousPageSections = currentPageSections;

    if (Array.isArray(pageData.markers)) {
      for (const m of pageData.markers) {
        if (!m || typeof m.name !== "string" || !m.name.trim()) continue;
        const key = extractedMarkerKey(m);
        const existing = markersByKey.get(key);
        if (!existing) {
          markersByKey.set(key, m);
        } else {
          // Keep the version with the more descriptive name
          // ("Haemoglobin (Hb)" > "Hb") and richer explanation.
          if (m.name.length > existing.name.length) existing.name = m.name;
          if ((m.explanation || "").length > (existing.explanation || "").length) {
            existing.explanation = m.explanation;
          }
          if (!existing.advice && m.advice) existing.advice = m.advice;
        }
      }
    }
  }

  aggregated.markers = Array.from(markersByKey.values());

  // Merge qualitative same-name rows. Some labs print one cell with two
  // qualities (e.g. RBC Morphology = "Normocytic / Normochromic") which
  // the AI may split into two rows with the same name and no numeric
  // range. Collapse those into a single row with comma-joined value.
  // Only applies when range is empty/dash and status is normal —
  // numeric markers with the same name but different values stay
  // separate (legitimate duplicates from re-tests).
  const qualitativeByName = new Map<string, LabMarker>();
  const merged: LabMarker[] = [];
  for (const m of aggregated.markers) {
    if (!isQualitativeRow(m)) {
      merged.push(m);
      continue;
    }
    const nameKey = canonicalMarkerText(m.name);
    const existing = qualitativeByName.get(nameKey);
    if (!existing) {
      qualitativeByName.set(nameKey, m);
      merged.push(m);
    } else if (canonicalMarkerText(existing.value) !== canonicalMarkerText(m.value)) {
      existing.value = `${existing.value}, ${m.value}`.trim();
    }
  }
  aggregated.markers = merged;

  const severityRank: Record<string, number> = { critical: 0, high: 1, low: 2, normal: 3 };
  aggregated.markers.sort((a, b) => (severityRank[a.status] ?? 4) - (severityRank[b.status] ?? 4));
  aggregated.summary = aggregated.markers.length ? buildLocalSummary(aggregated.markers) : "";
  return aggregated;
}

const statusColors = {
  normal: { color: "bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200", icon: CheckCircle2, labelKey: "lab.normal" },
  low: { color: "bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200", icon: ArrowDown, labelKey: "lab.low" },
  high: { color: "bg-orange-100 text-orange-800 dark:bg-orange-900 dark:text-orange-200", icon: ArrowUp, labelKey: "lab.high" },
  critical: { color: "bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200", icon: ShieldAlert, labelKey: "lab.critical" },
};

export default function LabInsightsPage() {
  return (
    <Suspense fallback={<div className="flex justify-center p-12"><Loader2 className="h-6 w-6 animate-spin text-primary" aria-label="Loading Lab Insights" /></div>}>
      <LabInsightsForRequestedMember />
    </Suspense>
  );
}

function LabInsightsForRequestedMember() {
  const requestedMemberId = useSearchParams().get("memberId") ?? "";
  return <LabInsightsForm key={requestedMemberId} requestedMemberId={requestedMemberId} />;
}

function LabInsightsForm({ requestedMemberId }: { requestedMemberId: string }) {
  const router = useRouter();
  const { locale, t } = useLocale();
  const { members: localMembers } = useMembers();
  const { members: accessibleMembers, userId, loading: accessLoading, error: accessError } = useAccessibleMembers();
  const allMembers = [
    ...accessibleMembers,
    ...localMembers.filter((member) => member.user_id === userId && !accessibleMembers.some((accessible) => accessible.id === member.id)).map((member) => ({ ...member, accessRole: "OWNER" as const, isShared: false, sharedByName: null })),
  ];
  const members = allMembers.filter((member) => member.accessRole === "OWNER" || member.accessRole === "EDITOR");
  const requestedViewer = allMembers.some((member) => member.id === requestedMemberId && member.accessRole === "VIEWER");
  const canUpload = !accessLoading && !requestedViewer && members.length > 0;
  const { addMetric } = useHealthMetrics();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [diagnosticSections, setDiagnosticSections] = useState<ReviewedDiagnosticSection[]>([]);
  const [pendingAttachment, setPendingAttachment] = useState<UploadedMedicalFile | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [extractionMeta, setExtractionMeta] = useState<ExtractionMeta | null>(null);
  const [preparedPages, setPreparedPages] = useState<PreparedReportPage[]>([]);
  const [pageResults, setPageResults] = useState<PageExtractionResult[]>([]);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [imageBlob, setImageBlob] = useState<File | null>(null);
  const [insights, setInsights] = useState<LabInsight | null>(null);
  const [memberSelection, setSelectedMemberId] = useState<string | null>(null);
  // Resolve the URL member when the family list loads, while allowing manual changes.
  const preferredMemberId = members.find((member) => member.id === requestedMemberId)?.id ?? "";
  const selectedMemberId = members.find((member) => member.id === memberSelection)?.id
    ?? (memberSelection === null ? preferredMemberId || (members.length === 1 ? members[0].id : "") : "");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [duplicateMode, setDuplicateMode] = useState<DuplicateMode>("update");
  const [saveSummary, setSaveSummary] = useState<ReportSaveSummary | null>(null);
  const [duplicatePreview, setDuplicatePreview] = useState<{
    key: string;
    days: { check: SameDayCheck; matches: SameDayDuplicates }[];
    error: boolean;
  } | null>(null);
  const [trendRefreshCount, setTrendRefreshCount] = useState(0);
  const [trendMemberId, setTrendMemberId] = useState("");
  // Review the extracted values before saving them to the member's records.
  const [review, setReview] = useState<{ reportDate: string; labName: string; markers: SourcedReviewedBiomarker[] } | null>(null);
  const [hasMarkerEdits, setHasMarkerEdits] = useState(false);
  const [pendingRecord, setPendingRecord] = useState<{ id: string; attachmentOnly: boolean } | null>(null);
  // Multi-page PDF progress state
  const [pageProgress, setPageProgress] = useState<{ current: number; total: number; stage: "rendering" | "analyzing" | "summary" | ""; label?: string }>({ current: 0, total: 0, stage: "" });

  // Group checks by reviewed date, including diagnostics with a different examination date.
  const checksByDate = new Map<string, SameDayCheck>();
  if (selectedMemberId && review && !saved) {
    if (isValidReportDate(review.reportDate) && review.markers.length) {
      checksByDate.set(review.reportDate, {
        memberId: selectedMemberId,
        reportDate: review.reportDate,
        canonicalNames: [...new Set(review.markers.map((marker) => normalizeBiomarkerName(marker.canonicalName)).filter(Boolean))],
        diagnosticReportTypes: [],
      });
    }
    for (const section of diagnosticSections) {
      if (!isValidReportDate(section.reportDate)) continue;
      const check = checksByDate.get(section.reportDate) ?? {
        memberId: selectedMemberId, reportDate: section.reportDate, canonicalNames: [], diagnosticReportTypes: [],
      };
      if (!check.diagnosticReportTypes.includes(section.reportType)) check.diagnosticReportTypes.push(section.reportType);
      checksByDate.set(section.reportDate, check);
    }
  }
  const duplicateCheckKey = JSON.stringify([...checksByDate.values()]);
  const checkingDuplicates = duplicateCheckKey !== "[]" && duplicatePreview?.key !== duplicateCheckKey;

  // Refresh the preview after date, marker name, or diagnostic type edits.
  useEffect(() => {
    const checks: SameDayCheck[] = JSON.parse(duplicateCheckKey);
    if (!checks.length) return;
    const controller = new AbortController();
    let requestTimeout: number | undefined;
    const timer = window.setTimeout(async () => {
      // A stalled duplicate preview must also release the Save button.
      requestTimeout = window.setTimeout(() => {
        controller.abort();
        setDuplicatePreview({ key: duplicateCheckKey, days: [], error: true });
      }, LAB_REQUEST_TIMEOUT_MS);
      try {
        const days = await Promise.all(checks.map(async (check) => {
          const response = await fetch("/api/lab-insights/check-duplicates", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(check),
            signal: controller.signal,
          });
          if (!response.ok) throw new Error("Overlap check failed");
          const matches: SameDayDuplicates = await response.json();
          return { check, matches };
        }));
        if (!controller.signal.aborted) setDuplicatePreview({ key: duplicateCheckKey, days, error: false });
      } catch {
        if (!controller.signal.aborted) setDuplicatePreview({ key: duplicateCheckKey, days: [], error: true });
      } finally {
        window.clearTimeout(requestTimeout);
      }
    }, 250);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(requestTimeout);
      controller.abort();
    };
  }, [duplicateCheckKey]);

  const currentPreview = duplicatePreview?.key === duplicateCheckKey ? duplicatePreview : null;
  const originalMarkerStatuses = new Map(insights?.markers.map((marker) => [reviewMarkerKey(marker), marker.status]));
  const overlappingDays = currentPreview?.days.filter(({ matches }) =>
    matches.biomarkers.length || matches.diagnosticReportTypes.length) ?? [];

  // Live count of saved lab_reports for the selected member, used to
  // gate the "Compare with Previous Report" button — only show it once
  // the member has at least 2 reports (one prior + the one just saved).
  // Reactive via Dexie's useLiveQuery so it updates instantly after save.
  const memberLabReportCount = useLiveQuery(
    async () => {
      if (!selectedMemberId) return 0;
      const recs = await db.records
        .where("member_id")
        .equals(selectedMemberId)
        .filter((r) => !r.is_deleted && r.type === "lab_report")
        .toArray();
      return recs.length;
    },
    [selectedMemberId]
  ) ?? 0;

  function initializeCombinedReview(analysis: LabInsight) {
    const sections = analysis.diagnosticSections.map(createDiagnosticReview);
    setInsights({ ...analysis, diagnosticSections: analysis.diagnosticSections.map((section, index) => ({ ...section, reviewId: sections[index].id })) });
    setDiagnosticSections(sections);
    setReview({
      reportDate: getReviewReportDate(analysis.report_date),
      labName: analysis.lab_name || "",
      markers: analysis.markers.filter((marker) => typeof marker?.name === "string" && marker.name.trim()).map((marker) => ({ ...createReviewedBiomarker(marker), sourceKey: reviewMarkerKey(marker) })),
    });
    setHasMarkerEdits(false);
  }

  function updateReviewedBiomarker(index: number, field: "canonicalName" | "result" | "unit", value: string) {
    setReview((previous) => previous ? {
      ...previous,
      markers: previous.markers.map((marker, position) => position === index ? {
        ...marker,
        [field]: value,
        status: null,
        explanation: "",
        advice: "",
      } : marker),
    } : previous);
    setHasMarkerEdits(true);
  }

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !canUpload || !selectedMemberId || isAnalyzing) return;

    e.target.value = "";
    try {
      validateMedicalFile(file);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Choose a valid report file.");
      return;
    }
    setPendingAttachment(null);
    setImageBlob(file);
    setSaved(false);
    setSaveError(null);
    setDuplicateMode("update");
    setDuplicatePreview(null);
    setSaveSummary(null);
    setInsights(null);
    setReview(null);
    setDiagnosticSections([]);
    setExtractionMeta(null);
    setPreparedPages([]);
    setPageResults([]);
    setHasMarkerEdits(false);
    setPendingRecord(null);
    e.target.value = "";

    if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) {
      setPreviewUrl(null);
      await analyzePdfReport(file);
    } else {
      setIsAnalyzing(true);
      try {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(new Error("Couldn't open the image."));
          reader.readAsDataURL(file);
        });
        setPreviewUrl(dataUrl);
        await analyzeImageReport(dataUrl);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Couldn't open the image.");
      } finally {
        setIsAnalyzing(false);
      }
    }
  };

  // Standalone photos use the same single-image extraction path as scanned pages.
  async function analyzeImageReport(dataUrl: string) {
    const payload = await compressDataUrl(dataUrl, 1600, 0.85);
    const pages: PreparedReportPage[] = [{ kind: "image", pageNum: 1, totalPages: 1, dataUrl: payload }];
    setPreparedPages(pages);
    await readReportPages(pages, 1, [], false, {});
  }

  async function analyzePdfReport(file: File) {
    setIsAnalyzing(true);
    setPageProgress({ current: 0, total: 0, stage: "rendering" });
    try {
      const pages: PreparedReportPage[] = [];
      const failureReasons: Record<string, PageFailureReason> = {};
      const totalPages = await prepareCombinedReportPages(file, async (page) => {
        if (page.kind === "image" && !pages.some((prepared) => prepared.kind === "image")) setPreviewUrl(page.dataUrl);
        pages.push(page);
      }, (pageNum, totalPages, current, total) => setPageProgress({
        current, total, stage: "rendering", label: `Preparing page ${pageNum} of ${totalPages}…`,
      }), (pageNum, reason) => { failureReasons[pageNum] = reason; });
      setPreparedPages(pages);
      if (!totalPages) throw new Error("PDF has no pages.");
      await readReportPages(pages, totalPages, [], false, failureReasons);
    } catch (error) {
      console.error("PDF analysis failed:", error);
      toast.error(error instanceof Error && error.message === "PDF opening timed out" ? "Opening the PDF timed out. Please try again." : "Couldn't open the PDF.");
    } finally {
      setIsAnalyzing(false);
      setPageProgress({ current: 0, total: 0, stage: "" });
    }
  }

  async function retryFailedPages() {
    if (!extractionMeta?.failedPages.length || !imageBlob || reviewLocked) return;
    setIsAnalyzing(true);
    try {
      const failedPages = extractionMeta.failedPages;
      const failureReasons = { ...extractionMeta.failedPageReasons };
      const pages = [...preparedPages];
      // Reuse cached text or images and prepare only pages that failed during PDF reading.
      const missing = failedPages.filter((pageNum) => !pages.some((page) => page.pageNum === pageNum));
      if (missing.length) {
        try {
          await prepareCombinedReportPages(imageBlob, async (page) => {
            pages.push(page);
            delete failureReasons[page.pageNum];
          }, (pageNum, totalPages, current, total) => setPageProgress({
            current, total, stage: "rendering", label: `Preparing page ${pageNum} of ${totalPages}…`,
          }), (pageNum, reason) => { failureReasons[pageNum] = reason; }, missing);
        } catch (error) {
          console.warn("Couldn't reopen PDF for rendering retry:", error);
        }
        setPreparedPages(pages);
      }
      await readReportPages(pages.filter((page) => failedPages.includes(page.pageNum)), extractionMeta.totalPages, pageResults, true, failureReasons);
    } catch (error) {
      console.error("Page retry failed:", error);
      toast.error("Couldn't retry the failed pages. Your current results can still be saved.");
    } finally {
      setIsAnalyzing(false);
      setPageProgress({ current: 0, total: 0, stage: "" });
    }
  }

  async function readReportPages(pages: PreparedReportPage[], totalPages: number, previousResults: PageExtractionResult[], retrying: boolean, failureReasons: Record<string, PageFailureReason>) {
    const batches = createReportPageBatches(pages);
    const results = new Map(previousResults.map((result) => [result.pageNum, result]));
    let completedPages = 0;
    for (const [index, batch] of batches.entries()) {
      const pageNumbers = batch.map((page) => page.pageNum);
      const consecutive = pageNumbers.every((pageNum, offset) => pageNum === pageNumbers[0] + offset);
      const pageLabel = pageNumbers.length > 1 && consecutive
        ? `${pageNumbers[0]}–${pageNumbers[pageNumbers.length - 1]}` : pageNumbers.join(", ");
      const label = `Processing ${pageNumbers.length === 1 ? "page" : "pages"} ${pageLabel} of ${totalPages}…`;
      setPageProgress({ current: completedPages, total: pages.length, stage: "analyzing", label });
      if (index > 0) await waitForReportRequestDelay(REPORT_REQUEST_DELAY_MS);
      const { extracted, failedPageReasons, stop } = await extractReportPagesWithRetry(batch, selectedMemberId, locale);
      for (const result of extracted) results.set(result.pageNum, result);
      Object.assign(failureReasons, failedPageReasons);
      completedPages += batch.length;
      setPageProgress({ current: completedPages, total: pages.length, stage: "analyzing", label });
      if (stop) break;
    }

    // Audit metadata includes every original page, including rendering failures.
    const successfulResults = [...results.values()];
    const meta = buildExtractionMeta(totalPages, successfulResults, failureReasons);
    setPageResults(successfulResults);
    setExtractionMeta(meta);
    const aggregated = aggregateReportPages(successfulResults);
    if (meta.failedPages.length && aggregated.markers.length) {
      const abnormal = aggregated.markers.filter((marker) => marker.status !== "normal").length;
      aggregated.summary = `${aggregated.markers.length} markers extracted from readable pages. ${abnormal} marked for attention. Review the original file for missing results.`;
    }
    if (retrying) mergeRetriedReview(aggregated);
    else initializeCombinedReview(aggregated);
    if (meta.failedPages.length) toast.warning(`Could not read Pages ${meta.failedPages.join(", ")}. You can still save the report.`);
    else toast.success("Report ready for review.");

    if (aggregated.markers.length && !hasMarkerEdits && !meta.failedPages.length) {
      setPageProgress({ current: 1, total: 1, stage: "summary", label: "Preparing report summary…" });
      await waitForReportRequestDelay(REPORT_REQUEST_DELAY_MS);
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), REPORT_EXTRACTION_TIMEOUT_MS);
      try {
        const res = await fetch("/api/lab-insights", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mode: "summary", locale, memberId: selectedMemberId, markers: aggregated.markers.map(({ name, value, normal_range, status }) => ({ name, value, normal_range, status })) }),
          signal: controller.signal,
        });
        if (res.ok) {
          const summary = await res.json();
          if (summary.patient_summary) setInsights((previous) => previous ? {
            ...previous,
            patient_summary: summary.patient_summary,
            urgent_attention: Array.isArray(summary.urgent_attention) ? summary.urgent_attention : [],
          } : previous);
        }
      } catch (error) {
        console.warn("Holistic summary failed:", error);
      } finally {
        clearTimeout(timeout);
      }
    }
  }

  // Reconcile the newly complete extraction with the review, retaining corrections
  // and user-removed sections. Diagnostic source keys survive continuation merges.
  function mergeRetriedReview(aggregated: AggregatedLabInsight) {
    if (!insights || !review) {
      initializeCombinedReview(aggregated);
      return;
    }
    const oldMarkers = new Set(insights.markers.map(reviewMarkerKey));
    const nextMarkers = [...review.markers];
    for (const marker of aggregated.markers) {
      const sourceKey = reviewMarkerKey(marker);
      const oldIndex = nextMarkers.findIndex((item) => item.sourceKey === sourceKey);
      if (!oldMarkers.has(sourceKey)) {
        nextMarkers.push({ ...createReviewedBiomarker(marker), sourceKey });
      } else if (oldIndex !== -1 && !hasMarkerEdits) {
        // A qualitative row may have gained an additional printed result.
        nextMarkers[oldIndex] = { ...createReviewedBiomarker(marker), sourceKey };
      }
    }
    setReview({
      ...review,
      reportDate: !insights.markers.length || (!insights.report_date && review.reportDate === getReviewReportDate(insights.report_date)) ? getReviewReportDate(aggregated.report_date) : review.reportDate,
      labName: review.labName || aggregated.lab_name || "",
      markers: nextMarkers,
    });

    const oldSections = insights.diagnosticSections as SourcedDiagnosticReport[];
    const mergedSections: ReviewedDiagnosticSection[] = [];
    for (const section of aggregated.diagnosticSections) {
      const matching = oldSections.filter((previous) => previous.sourceKeys?.some((key) => section.sourceKeys.includes(key)));
      if (!matching.length) {
        const reviewed = createDiagnosticReview(section);
        section.reviewId = reviewed.id;
        mergedSections.push(reviewed);
        continue;
      }
      const reviewed = diagnosticSections.filter((item) => matching.some((previous) => previous.reviewId === item.id));
      // Do not restore a section the user deliberately removed.
      if (!reviewed.length) continue;
      const [first, ...rest] = reviewed;
      section.reviewId = first.id;
      const oldFindings = matching.flatMap((previous) => previous.keyFindings);
      const oldImpressions = matching.flatMap((previous) => (previous.impression || "").split("\n"));
      mergedSections.push({
        ...first,
        reportType: first.reportType === "Other diagnostic report" && !matching[0].reportType ? section.reportType ?? first.reportType : first.reportType,
        reportDate: first.reportDate || section.reportDate || "",
        facilityName: first.facilityName || section.facilityName || "",
        findingsText: [...new Set([...reviewed.flatMap((item) => item.findingsText.split("\n")), ...section.keyFindings.filter((finding) => !oldFindings.includes(finding))].filter(Boolean))].join("\n"),
        impression: [...new Set([first.impression, ...rest.map((item) => item.impression), ...(section.impression || "").split("\n").filter((item) => !oldImpressions.includes(item))].filter(Boolean))].join("\n"),
      });
    }
    setDiagnosticSections(mergedSections);
    setInsights(aggregated);
  }

  const resetAll = () => {
    setPreviewUrl(null);
    setInsights(null);
    setReview(null);
    setDiagnosticSections([]);
    setExtractionMeta(null);
    setPreparedPages([]);
    setPageResults([]);
    setHasMarkerEdits(false);
    setPendingRecord(null);
    setImageBlob(null);
    setPendingAttachment(null);
    setSelectedMemberId(null);
    setSaved(false);
    setSaveError(null);
    setDuplicateMode("update");
    setDuplicatePreview(null);
    setSaveSummary(null);
    setSaving(false);
  };

  // Upload once and submit every reviewed section together using stable record IDs.
  async function saveReviewedReport(attachmentOnly = false) {
    attachmentOnly = pendingRecord?.attachmentOnly ?? attachmentOnly;
    const selectedMember = members.find((member) => member.id === selectedMemberId);
    if (!selectedMember || !imageBlob || !insights || !review || saving || isAnalyzing || requestedViewer || (!attachmentOnly && checkingDuplicates)) return;

    setSaveError(null);
    const parsedLab = !attachmentOnly && review.markers.length ? reviewedLabReportSchema.safeParse({
      ...review,
      patientName: insights.patient_name || "",
      summary: hasMarkerEdits ? "" : insights.summary || "",
      patientSummary: hasMarkerEdits ? "" : insights.patient_summary || "",
      urgentAttention: hasMarkerEdits ? [] : insights.urgent_attention || [],
    }) : null;
    if (parsedLab && !parsedLab.success) {
      setSaveError("Enter a valid lab report date and a name and result for every marker.");
      return;
    }
    const report = parsedLab?.data;
    const confirmedDiagnostics = [];
    for (const section of attachmentOnly ? [] : diagnosticSections) {
      const parsed = diagnosticReportSchema.safeParse({
        ...section,
        keyFindings: section.findingsText.split("\n").map((line) => line.trim()).filter(Boolean),
      });
      if (!parsed.success) {
        setSaveError("Check each diagnostic report date and findings before saving.");
        return;
      }
      confirmedDiagnostics.push({ healthRecordId: section.id, report: parsed.data });
    }
    if (!report && !confirmedDiagnostics.length && !extractionMeta) return;

    setSaving(true);
    try {
      const recordId = pendingRecord?.id ?? (report ? crypto.randomUUID() : confirmedDiagnostics[0]?.healthRecordId ?? crypto.randomUUID());
      setPendingRecord({ id: recordId, attachmentOnly });

      let attachment = pendingAttachment;
      if (!attachment) {
        attachment = await uploadOriginalMedicalFile(imageBlob, selectedMemberId, recordId);
        setPendingAttachment(attachment);
      }
      const response = await fetch("/api/lab-insights/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ memberId: selectedMemberId, healthRecordId: recordId, report, diagnosticSections: confirmedDiagnostics, attachment, extractionMeta: extractionMeta ?? undefined, mode: duplicateMode }),
      });
      if (!response.ok) {
        const failure = await response.json().catch(() => null);
        throw new Error(typeof failure?.error === "string" ? failure.error : "Failed to save report. Try again.");
      }
      const savedReport = await response.json();

      // Refresh the owner's local lab cache only after the combined save succeeds.
      let savedVitals: string[] = [];
      if (report && !selectedMember.isShared) {
        try {
          if (savedReport.labRecord) {
            const cachedRecord = await db.records.get(savedReport.labRecord.id);
            await db.records.put({ ...cachedRecord, ...savedReport.labRecord });
          }
          const addedNames = new Set<string>(savedReport.addedCanonicalNames);
          const addedMarkers = [...new Map(report.markers
            .filter((marker) => addedNames.has(normalizeBiomarkerName(marker.canonicalName)))
            .map((marker) => [normalizeBiomarkerName(marker.canonicalName), marker])).values()];
          if (addedMarkers.length) {
            savedVitals = await autoSaveVitalsFromMarkers(addedMarkers.map((marker) => ({
              name: normalizeBiomarkerName(marker.canonicalName),
              value: [marker.result, marker.unit].filter(Boolean).join(" "),
            })), selectedMemberId, report.reportDate, addMetric);
          }
        } catch (error) {
          console.error("Lab cache or vitals save failed:", error);
          toast.warning("Report saved. Some local data couldn't be refreshed.");
        }
      }
      setSaveSummary({
        addedCount: savedReport.addedCount,
        updatedCount: savedReport.updatedCount,
        skippedCount: savedReport.skippedCount,
      });
      setSaved(true);
      setTrendMemberId(selectedMemberId);
      setTrendRefreshCount((count) => count + 1);
      toast.success(`Report saved for ${selectedMember.name}${savedVitals.length ? " + " + savedVitals.join(", ") + " added to Vitals" : ""}`, {
        action: { label: "View", onClick: () => router.push(`/family/${selectedMemberId}`) },
      });
    } catch (error) {
      console.error("Save failed:", error);
      // Some upload or API errors have no message. Keep a readable fallback in the Save card until retry or reset.
      setSaveError((error instanceof Error ? error.message.trim() : "") || "Failed to save report. Try again.");
    } finally {
      setSaving(false);
    }
  }

  const reviewLocked = isAnalyzing || saving || saved || Boolean(pendingRecord);

  return (
    <div>
      <AppHeader title={t("lab.title")} showBack />
      <div className="p-4 space-y-4">
        {/* Upload Section */}
        {accessLoading && <p className="text-sm text-muted-foreground">Loading profile access…</p>}
        {accessError && <p className="text-sm text-destructive" role="alert">{accessError}</p>}
        {requestedViewer && <p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">You have Viewer access to this profile. Its saved results and AI insights are available below.</p>}
        {!insights && !isAnalyzing && canUpload && (
          <>
            <Card className="bg-primary/5 border-primary/20">
              <CardContent className="py-3">
                <div className="flex items-start gap-2">
                  <Info className="h-4 w-4 text-primary mt-0.5 shrink-0" />
                  <p className="text-sm text-muted-foreground">
                    Upload a lab, scan or combined health checkup report. AI will identify lab results and written diagnostic findings for you to review.
                  </p>
                </div>
              </CardContent>
            </Card>

            <div className="space-y-1.5">
              <label htmlFor="lab-upload-member" className="text-sm font-medium">Upload for</label>
              <select id="lab-upload-member" className="w-full rounded-xl border bg-background px-3 py-2.5 text-sm" value={selectedMemberId || ""} onChange={(event) => setSelectedMemberId(event.target.value)}>
                <option value="">Select family member</option>
                {members.map((member) => <option key={member.id} value={member.id}>{member.name}{member.isShared ? " (Co-Manager)" : ""}</option>)}
              </select>
            </div>

            <Card
              className="transition-colors"
            >
              <CardContent className="flex flex-col items-center py-12">
                <div className="rounded-full bg-primary/10 p-6 mb-4">
                  <Upload className="h-10 w-10 text-primary" />
                </div>
                <Button disabled={!selectedMemberId} onClick={() => fileInputRef.current?.click()}>+ Upload Report</Button>
                <p className="text-sm text-muted-foreground text-center">
                  PDF or image
                </p>
                {selectedMemberId && <p className="mt-3 text-sm font-semibold text-primary">Uploading for {members.find((member) => member.id === selectedMemberId)?.name}</p>}
              </CardContent>
            </Card>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,application/pdf"
              onChange={handleUpload}
              className="hidden"
            />
          </>
        )}

        {/* Loading with page-by-page progress */}
        {isAnalyzing && (
          <div className="flex flex-col items-center py-12 space-y-4">
            {previewUrl ? (
              <div className="w-24 h-32 rounded-xl overflow-hidden border shadow">
                <img src={previewUrl} alt="" className="w-full h-full object-cover" />
              </div>
            ) : (
              <div className="w-24 h-32 rounded-xl border shadow flex items-center justify-center bg-muted">
                <FileText className="h-10 w-10 text-muted-foreground" />
              </div>
            )}
            <Loader2 className="h-8 w-8 animate-spin text-primary" />

            {pageProgress.total > 0 ? (
              <>
                <p className="text-sm font-medium" role="status">
                  {pageProgress.label}
                </p>
                {/* Progress bar */}
                <div className="w-full max-w-xs h-1.5 bg-muted rounded-full overflow-hidden">
                  <div
                    className="h-full bg-primary transition-all duration-300"
                    style={{
                      width: `${Math.round((pageProgress.current / pageProgress.total) * 100)}%`,
                    }}
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  {pageProgress.stage === "rendering"
                    ? "Reading PDF text and preparing scanned pages..."
                    : pageProgress.stage === "summary"
                      ? "Summarizing the extracted findings."
                      : "Extracting lab markers and diagnostic findings."}
                </p>
              </>
            ) : (
              <>
                <p className="text-sm text-muted-foreground">{t("lab.analyzing")}</p>
                <p className="text-xs text-muted-foreground">Reading lab and diagnostic sections</p>
              </>
            )}
          </div>
        )}

        {/* Results */}
        {insights && review && (
          <>
            {/* Report Header */}
            <Card>
              <CardContent className="py-3">
                <div className="flex items-start gap-3">
                  {previewUrl && (
                    <div className="w-12 h-16 rounded-lg overflow-hidden border shrink-0">
                      <img src={previewUrl} alt="" className="w-full h-full object-cover" />
                    </div>
                  )}
                  <div>
                    <div className="flex items-center gap-2">
                      <FileText className="h-4 w-4 text-primary" />
                      <h3 className="font-semibold">Review Report</h3>
                    </div>
                    {imageBlob && <p className="text-xs text-muted-foreground break-all">{imageBlob.name}</p>}
                    {insights.patient_name && (
                      <p className="text-sm text-muted-foreground">Patient: {insights.patient_name}</p>
                    )}
                    {review.markers.length > 0 && review.labName && (
                      <p className="text-xs text-muted-foreground">{review.labName}</p>
                    )}
                    {review.markers.length > 0 && review.reportDate && (
                      <p className="text-xs text-muted-foreground">Date: {review.reportDate}</p>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>

            {!!extractionMeta?.failedPages.length && <div role="alert" className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
              <p className="font-semibold">Could not read Pages {extractionMeta.failedPages.join(", ")}</p>
              {extractionMeta.failedPageReasons && (
                <ul className="list-disc pl-5 text-xs">
                  {extractionMeta.failedPages.map((pageNum) => extractionMeta.failedPageReasons?.[pageNum] && (
                    <li key={pageNum}>Page {pageNum}: {extractionMeta.failedPageReasons[pageNum]}</li>
                  ))}
                </ul>
              )}
              <p>{saved ? "The full original file is attached to your records." : "You can save the available findings or the attachment alone. The full original file will still be attached."}</p>
              {!saved && <Button variant="outline" size="sm" disabled={reviewLocked || !selectedMemberId} onClick={retryFailedPages}>Retry Failed Pages</Button>}
            </div>}
            {extractionMeta && !extractionMeta.failedPages.length && <p className="text-xs text-muted-foreground">✓ All {extractionMeta.totalPages} pages read{extractionMeta.noMedicalDataPages.length ? ` · No medical data on pages ${extractionMeta.noMedicalDataPages.join(", ")}` : ""}</p>}
            {!review.markers.length && !diagnosticSections.length && <p className="text-sm text-muted-foreground">No extracted findings to review. You can save the original file to Records.</p>}

            {/* Doctor's Note — AI-generated warm explanation, the headline
                a patient reads first. Renders above urgent-attention so it
                sets the tone before any red banner. */}
            {review.markers.length > 0 && !hasMarkerEdits && insights.patient_summary && (
              <Card className="border-primary/30 bg-primary/5">
                <CardContent className="py-4">
                  <div className="flex items-center gap-2 mb-2">
                    <Sparkles className="h-4 w-4 text-primary" />
                    <p className="text-sm font-semibold text-primary">
                      Doctor&apos;s Note
                    </p>
                  </div>
                  <p className="text-sm leading-relaxed whitespace-pre-line">
                    {insights.patient_summary}
                  </p>
                </CardContent>
              </Card>
            )}

            {/* Urgent Attention */}
            {review.markers.length > 0 && !hasMarkerEdits && insights.urgent_attention && insights.urgent_attention.length > 0 && (
              <Card className="border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950">
                <CardContent className="py-3">
                  <div className="flex items-center gap-2 mb-2">
                    <ShieldAlert className="h-4 w-4 text-red-600" />
                    <p className="text-sm font-semibold text-red-700 dark:text-red-400">
                      {t("lab.urgent")}
                    </p>
                  </div>
                  {insights.urgent_attention.map((item, i) => (
                    <p key={i} className="text-sm text-red-600 dark:text-red-400">• {item}</p>
                  ))}
                </CardContent>
              </Card>
            )}

            {/* One-line headline summary — kept as a quick stat strip below
                the Doctor's Note. Hidden if patient_summary exists to avoid
                redundancy. */}
            {review.markers.length > 0 && !hasMarkerEdits && insights.summary && !insights.patient_summary && (
              <Card className="bg-muted/50">
                <CardContent className="py-3">
                  <p className="text-sm">{insights.summary}</p>
                </CardContent>
              </Card>
            )}

            {/* Quick Stats */}
            {review.markers.length > 0 && (
              <div className="grid grid-cols-4 gap-2">
                {["normal", "low", "high", "critical"].map((status) => {
                  const count = review.markers.filter((m) => m.status === status).length;
                  const config = statusColors[status as keyof typeof statusColors];
                  const Icon = config.icon;
                  return (
                    <div key={status} className={`rounded-lg p-2 text-center ${config.color}`}>
                      <Icon className="h-4 w-4 mx-auto mb-0.5" />
                      <p className="text-lg font-bold">{count}</p>
                      <p className="text-[10px]">{t(config.labelKey)}</p>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Review lab metadata and results only when markers were extracted. */}
            {review.markers.length > 0 && <>
            <Card>
              <CardContent className="space-y-3 py-4">
                <h3 className="font-semibold text-sm">{saved ? "Report details" : "Review report details"}</h3>
                {!saved && <p className="text-xs text-muted-foreground">Check the date, laboratory and extracted results against your original report before saving.</p>}
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="space-y-1 text-xs font-medium">
                    <span>Report date</span>
                    <input type="date" required disabled={reviewLocked} value={review.reportDate}
                      onChange={(event) => setReview((previous) => previous ? { ...previous, reportDate: event.target.value } : previous)}
                      className="block min-h-10 w-full rounded-md border bg-background px-3 text-sm disabled:opacity-70" />
                  </label>
                  <label className="space-y-1 text-xs font-medium">
                    <span>Lab name</span>
                    <input type="text" disabled={reviewLocked} value={review.labName} placeholder="Laboratory name"
                      onChange={(event) => setReview((previous) => previous ? { ...previous, labName: event.target.value } : previous)}
                      className="block min-h-10 w-full rounded-md border bg-background px-3 text-sm disabled:opacity-70" />
                  </label>
                </div>
              </CardContent>
            </Card>

            {/* Keep each printed name visible next to its editable canonical name. */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">Lab Markers Found ({review.markers.length})</h3>
                {!reviewLocked && (diagnosticSections.length > 0 || extractionMeta?.status === "partial") && <Button variant="ghost" size="sm" onClick={() => setReview({ ...review, markers: [] })}>Remove lab section</Button>}
              </div>
              {hasMarkerEdits && <p className="text-xs text-muted-foreground">Edited results have no AI status or explanation. Check them against the printed reference ranges.</p>}
              {review.markers.map((marker, index) => ({ marker, index })).sort((a, b) => {
                const rank: Record<string, number> = { critical: 0, high: 1, low: 2, normal: 3 };
                // Keep the original row order stable while users type corrections.
                return (rank[originalMarkerStatuses.get(a.marker.sourceKey) ?? ""] ?? 4) - (rank[originalMarkerStatuses.get(b.marker.sourceKey) ?? ""] ?? 4);
              }).map(({ marker, index }) => {
                const config = marker.status ? statusColors[marker.status] : null;
                const Icon = config?.icon;
                return (
                  <Card key={index}>
                    <CardContent className="space-y-2 py-3">
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-xs text-muted-foreground">Printed: <span className="font-medium text-foreground">{marker.originalName}</span></p>
                        {config && Icon ? <Badge className={`${config.color} text-[10px] gap-1`}>
                          <Icon className="h-3 w-3" /> {t(config.labelKey)}
                        </Badge> : <Badge variant="outline" className="text-[10px]">Status unconfirmed</Badge>}
                      </div>
                      <label className="block space-y-1 text-xs font-medium">
                        <span>Canonical name</span>
                        <input type="text" required disabled={reviewLocked} value={marker.canonicalName}
                          onChange={(event) => updateReviewedBiomarker(index, "canonicalName", event.target.value)}
                          onBlur={(event) => {
                            const normalized = normalizeBiomarkerName(event.target.value);
                            if (normalized !== event.target.value) updateReviewedBiomarker(index, "canonicalName", normalized);
                          }}
                          className="block min-h-10 w-full rounded-md border bg-background px-3 text-sm font-medium disabled:opacity-70" />
                      </label>
                      <div className="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-2">
                        <label className="space-y-1 text-xs font-medium">
                          <span>Result</span>
                          <input type="text" required disabled={reviewLocked} value={marker.result}
                            onChange={(event) => updateReviewedBiomarker(index, "result", event.target.value)}
                            className="block min-h-10 w-full rounded-md border bg-background px-3 text-sm font-semibold tabular-nums disabled:opacity-70" />
                        </label>
                        <label className="space-y-1 text-xs font-medium">
                          <span>Unit</span>
                          <input type="text" disabled={reviewLocked} value={marker.unit} placeholder="If printed"
                            onChange={(event) => updateReviewedBiomarker(index, "unit", event.target.value)}
                            className="block min-h-10 w-full rounded-md border bg-background px-3 text-sm disabled:opacity-70" />
                        </label>
                      </div>
                      <p className="text-xs text-muted-foreground">{t("lab.normal_range")}: {marker.normalRange || "—"}</p>
                      {marker.explanation && <p className="text-sm text-muted-foreground">{marker.explanation}</p>}
                      {marker.status && marker.status !== "normal" && marker.advice && (
                        <p className="text-xs bg-muted p-1.5 rounded">
                          💡 {marker.advice}
                        </p>
                      )}
                    </CardContent>
                  </Card>
                );
              })}
            </div>

            </>}
            <DiagnosticSectionsReview sections={diagnosticSections} locked={reviewLocked} onChange={setDiagnosticSections} />

            {!saved && checkingDuplicates && <p role="status" className="text-sm text-muted-foreground">Checking for existing results on the reviewed dates…</p>}
            {!saved && (overlappingDays.length > 0 || currentPreview?.error) && (
              <Card className="border-amber-200 bg-amber-50/50 dark:border-amber-800 dark:bg-amber-950/30">
                <CardContent className="py-4 space-y-3">
                  <h3 className="flex items-center gap-2 text-sm font-semibold"><Info className="h-4 w-4" />Existing report results</h3>
                  {currentPreview?.error && <p className="text-sm">Couldn't preview existing results. Your selection will still apply when you save.</p>}
                  {overlappingDays.map(({ check, matches }) => {
                    const date = new Date(check.reportDate + "T00:00:00Z").toLocaleDateString("en-GB", {
                      day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
                    });
                    return <div key={check.reportDate} className="space-y-1 text-sm">
                      {matches.biomarkers.length > 0 && <p>{matches.biomarkers.length} of {check.canonicalNames.length} markers already exist for {date} (possibly an interim or updated report).</p>}
                      {matches.diagnosticReportTypes.length > 0 && <p>Existing diagnostic reports for {date}: {matches.diagnosticReportTypes.join(", ")}.</p>}
                      {matches.biomarkers.length > 0 && <details className="text-xs text-muted-foreground">
                        <summary className="cursor-pointer">View existing marker values</summary>
                        <ul className="mt-1 space-y-1">
                          {matches.biomarkers.map((marker) => <li key={marker.canonicalName}>{marker.canonicalName} — {[marker.value ?? marker.valueText ?? "No value", marker.unit].filter((value) => value !== null).join(" ")}</li>)}
                        </ul>
                      </details>}
                    </div>;
                  })}
                  <label className="block space-y-1 text-sm font-medium">
                    How should existing results be handled?
                    <select className="w-full rounded-xl border bg-background p-2.5 text-sm" disabled={reviewLocked} value={duplicateMode}
                      onChange={(event) => setDuplicateMode(event.target.value as DuplicateMode)}>
                      <option value="update">Update existing &amp; add new (Recommended)</option>
                      <option value="skip">Skip existing, only add new markers</option>
                    </select>
                  </label>
                  <p className="text-xs text-muted-foreground">This choice also applies to overlapping diagnostic reports.</p>
                </CardContent>
              </Card>
            )}

            {/* ─── Save to Family Member ─────────────────────────── */}
            {!saved ? (
              <Card className="border-blue-200 dark:border-blue-800 bg-blue-50/50 dark:bg-blue-950/30">
                <CardContent className="py-4 space-y-3">
                  <div className="flex items-center gap-2">
                    <Save className="h-4 w-4 text-blue-600" />
                    <span className="text-sm font-semibold text-blue-800 dark:text-blue-300">
                      Save this report
                    </span>
                  </div>

                  <p className="text-sm">Save for <strong>{members.find((member) => member.id === selectedMemberId)?.name}</strong></p>
                  <p className="text-xs text-muted-foreground">Each confirmed section will link to the same original file.</p>

                  {pendingRecord && !saving && (
                    <p className="text-xs text-muted-foreground">Retry to finish saving all reviewed report sections.</p>
                  )}

                  {saveError && (
                    <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive break-words">
                      {saveError}
                    </p>
                  )}

                  <Button
                    className="w-full"
                    disabled={!canUpload || !selectedMemberId || saving || isAnalyzing || (!pendingRecord?.attachmentOnly && (checkingDuplicates || (!review.markers.length && !diagnosticSections.length && !extractionMeta) || (review.markers.length > 0 && !review.reportDate) || diagnosticSections.some((section) => !section.reportDate)))}
                    onClick={() => saveReviewedReport()}
                  >
                    {saving ? (
                      <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Saving...</>
                    ) : (
                      <><Save className="h-4 w-4 mr-2" />{pendingRecord ? "Retry report save" : "Save to Records"}</>
                    )}
                  </Button>
                  {extractionMeta?.status === "partial" && (review.markers.length > 0 || diagnosticSections.length > 0) && !pendingRecord && (
                    <Button variant="outline" className="w-full" disabled={!canUpload || !selectedMemberId || saving || isAnalyzing} onClick={() => saveReviewedReport(true)}>Save Original File Only</Button>
                  )}
                </CardContent>
              </Card>
            ) : (
              <Card className="border-green-200 dark:border-green-800 bg-green-50/50 dark:bg-green-950/30">
                <CardContent className="py-4 space-y-3">
                  <div className="flex items-center gap-2">
                    <Check className="h-5 w-5 text-green-600" />
                    <span className="text-sm font-semibold text-green-800 dark:text-green-300">
                      {pendingRecord?.attachmentOnly ? "Original file saved" : saveSummary && saveSummary.skippedCount > 0 && !saveSummary.addedCount && !saveSummary.updatedCount && extractionMeta?.status !== "partial"
                        ? "Existing results kept"
                        : `Report saved to ${members.find((m) => m.id === selectedMemberId)?.name || "member"}'s records`}
                    </span>
                  </div>
                  {saveSummary && <p className="text-sm" role="status">
                    {saveSummary.addedCount} added · {saveSummary.updatedCount} updated · {saveSummary.skippedCount} skipped
                  </p>}
                  {/* Compare button — only when this member has 2+ saved
                      lab_reports (this one + at least one prior).
                      Hidden on the first-ever report (nothing to compare). */}
                  {!pendingRecord?.attachmentOnly && review.markers.length > 0 && selectedMemberId && memberLabReportCount >= 2 && (
                    <Button
                      variant="default"
                      size="sm"
                      className="w-full"
                      onClick={() => router.push(`/lab-compare/${selectedMemberId}`)}
                    >
                      <ArrowLeftRight className="h-4 w-4 mr-2" />
                      Compare with Previous Report
                    </Button>
                  )}
                  {!pendingRecord?.attachmentOnly && review.markers.length > 0 && selectedMemberId && memberLabReportCount === 1 && (
                    <p className="text-xs text-muted-foreground">
                      First report saved. Upload another report later to see
                      what improved or worsened over time.
                    </p>
                  )}
                </CardContent>
              </Card>
            )}

            {/* Actions */}
            <Button variant="outline" className="w-full" disabled={saving || isAnalyzing} onClick={resetAll}>
              Analyze Another Report
            </Button>

            <p className="text-[10px] text-center text-muted-foreground px-4">
              AI-generated analysis for reference only. Always consult your doctor for medical decisions.
            </p>
          </>
        )}

        <TrendsAndAIInsights key={trendRefreshCount} members={allMembers} preferredMemberId={trendMemberId || requestedMemberId} />
      </div>
    </div>
  );
}

// Build a simple summary from aggregated markers (no extra AI call)
function buildLocalSummary(markers: LabMarker[]): string {
  const abnormal = markers.filter((m) => m.status !== "normal");
  if (abnormal.length === 0) {
    return `All ${markers.length} markers are within normal ranges. Your report looks healthy overall.`;
  }
  const critical = abnormal.filter((m) => m.status === "critical");
  const high = abnormal.filter((m) => m.status === "high");
  const low = abnormal.filter((m) => m.status === "low");

  const parts: string[] = [];
  if (critical.length > 0) {
    parts.push(`${critical.length} critical marker(s): ${critical.map((m) => m.name).join(", ")} — consult a doctor immediately.`);
  }
  if (high.length > 0) {
    parts.push(`${high.length} high: ${high.slice(0, 4).map((m) => m.name).join(", ")}${high.length > 4 ? "..." : ""}.`);
  }
  if (low.length > 0) {
    parts.push(`${low.length} low: ${low.slice(0, 4).map((m) => m.name).join(", ")}${low.length > 4 ? "..." : ""}.`);
  }
  parts.push(`${markers.length - abnormal.length} of ${markers.length} markers are normal. Please review abnormal values with your doctor.`);
  return parts.join(" ");
}

