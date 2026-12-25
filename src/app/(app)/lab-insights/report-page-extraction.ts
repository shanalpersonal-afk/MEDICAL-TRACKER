import { handleQuotaError } from "@/lib/ai/quota-client";
import { parseBiomarkerValue, splitBiomarkerResult } from "@/lib/lab/normalize";
import { mergeDiagnosticMeasurements, type ExtractedDiagnosticReport } from "@/app/api/lab-insights/diagnostic/diagnostic-report";
import type { ExtractionMeta, PageFailureReason } from "@/app/api/lab-insights/extraction-meta";
import type { PreparedReportPage } from "./render-report-pages";

export interface LabMarker {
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

export interface LabInsight {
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

export type PageExtractionResult = { pageNum: number; data: LabInsight };
export type SourcedDiagnosticReport = ExtractedDiagnosticReport & { sourceKeys: string[]; reviewId?: string };
export type AggregatedLabInsight = LabInsight & { diagnosticSections: SourcedDiagnosticReport[] };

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

export function reviewMarkerKey(marker: LabMarker) {
  return isQualitativeRow(marker) ? canonicalMarkerText(marker.name) : extractedMarkerKey(marker);
}

export const REPORT_EXTRACTION_TIMEOUT_MS = 65_000;
export const REPORT_REQUEST_DELAY_MS = 3_500;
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

export function waitForReportRequestDelay(delayMs: number) {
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

export function buildExtractionMeta(totalPages: number, results: PageExtractionResult[], failureReasons: Record<string, PageFailureReason>): ExtractionMeta {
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

export function aggregateReportPages(results: PageExtractionResult[]): AggregatedLabInsight {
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
        if (!previous.specialty || previous.specialty === "Other") previous.specialty = section.specialty;
        previous.measurements = mergeDiagnosticMeasurements(previous.measurements, section.measurements);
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

// Extract prepared pages in paced batches, retaining their original page numbers.
export async function extractPreparedReportPages(
  pages: PreparedReportPage[], totalPages: number, memberId: string, locale: string,
  failureReasons: Record<string, PageFailureReason>,
  onProgress: (current: number, total: number, label: string) => void,
) {
  const batches = createReportPageBatches(pages);
  const results = new Map<number, PageExtractionResult>();
  let completedPages = 0;
  for (const [index, batch] of batches.entries()) {
    const pageNumbers = batch.map((page) => page.pageNum);
    const consecutive = pageNumbers.every((pageNum, offset) => pageNum === pageNumbers[0] + offset);
    const pageLabel = pageNumbers.length > 1 && consecutive
      ? `${pageNumbers[0]}–${pageNumbers[pageNumbers.length - 1]}` : pageNumbers.join(", ");
    const label = `Processing ${pageNumbers.length === 1 ? "page" : "pages"} ${pageLabel} of ${totalPages}…`;
    onProgress(completedPages, pages.length, label);
    if (index > 0) await waitForReportRequestDelay(REPORT_REQUEST_DELAY_MS);
    const { extracted, failedPageReasons, stop } = await extractReportPagesWithRetry(batch, memberId, locale);
    for (const result of extracted) results.set(result.pageNum, result);
    Object.assign(failureReasons, failedPageReasons);
    completedPages += batch.length;
    onProgress(completedPages, pages.length, label);
    if (stop) break;
  }

  return [...results.values()];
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

