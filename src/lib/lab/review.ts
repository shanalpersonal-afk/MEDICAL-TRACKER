import { z } from "zod";
import {
  normalizeBiomarkerName,
  parseBiomarkerReferenceRange,
  parseBiomarkerValue,
  splitBiomarkerResult,
} from "./normalize";

export function isValidReportDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

export function getReviewReportDate(extractedDate?: string | null): string {
  if (extractedDate && isValidReportDate(extractedDate)) return extractedDate;
  const today = new Date();
  const year = today.getFullYear();
  const month = String(today.getMonth() + 1).padStart(2, "0");
  const day = String(today.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

const markerStatus = z.enum(["normal", "low", "high", "critical"]);

const reviewedBiomarkerSchema = z.object({
  originalName: z.string().trim().min(1),
  canonicalName: z.string().trim().min(1),
  result: z.string().trim().min(1),
  unit: z.string().trim(),
  normalRange: z.string().trim(),
  refLow: z.number().finite().nullable(),
  refHigh: z.number().finite().nullable(),
  status: markerStatus.nullable(),
  explanation: z.string(),
  advice: z.string(),
}).refine((marker) => marker.refLow === null || marker.refHigh === null || marker.refLow <= marker.refHigh, "Invalid reference range")
  .transform((marker) => ({
    ...marker,
    canonicalName: normalizeBiomarkerName(marker.canonicalName),
    ...splitBiomarkerResult(marker.result, marker.unit),
  }))
  .refine((marker) => marker.result.length > 0, "Enter a result");

export const reviewedLabReportSchema = z.object({
  reportDate: z.string().refine(isValidReportDate, "Enter a valid report date"),
  labName: z.string().trim(),
  patientName: z.string(),
  summary: z.string(),
  patientSummary: z.string(),
  urgentAttention: z.array(z.string()),
  markers: z.array(reviewedBiomarkerSchema).min(1),
});

export type ReviewedBiomarker = z.infer<typeof reviewedBiomarkerSchema>;
export type ReviewedLabReport = z.infer<typeof reviewedLabReportSchema>;

export function createReviewedBiomarker(marker: {
  name: string;
  value: string;
  unit?: string | null;
  normal_range?: string;
  refLow?: number | null;
  refHigh?: number | null;
  status?: string;
  explanation?: string;
  advice?: string;
}): ReviewedBiomarker {
  const originalName = marker.name.trim();
  const { result, unit } = splitBiomarkerResult(String(marker.value ?? ""), marker.unit);
  const normalRange = String(marker.normal_range ?? "");
  const range = parseBiomarkerReferenceRange(normalRange, unit);
  const status = markerStatus.safeParse(marker.status);
  const refLow = range.refLow ?? (normalRange.trim() && typeof marker.refLow === "number" && Number.isFinite(marker.refLow) ? marker.refLow : null);
  const refHigh = range.refHigh ?? (normalRange.trim() && typeof marker.refHigh === "number" && Number.isFinite(marker.refHigh) ? marker.refHigh : null);

  return {
    originalName,
    canonicalName: normalizeBiomarkerName(originalName),
    result,
    unit,
    normalRange,
    refLow: refLow !== null && refHigh !== null && refLow > refHigh ? null : refLow,
    refHigh: refLow !== null && refHigh !== null && refLow > refHigh ? null : refHigh,
    status: status.success ? status.data : null,
    explanation: String(marker.explanation ?? ""),
    advice: String(marker.advice ?? ""),
  };
}

// Build the existing record format and structured readings from the same reviewed values.
export function buildReviewedLabRecord(report: ReviewedLabReport) {
  const markers = report.markers.map((marker) => {
    const canonicalName = normalizeBiomarkerName(marker.canonicalName);
    return {
      name: canonicalName === normalizeBiomarkerName(marker.originalName) ? marker.originalName : canonicalName,
      originalName: marker.originalName,
      canonicalName,
      value: [marker.result, marker.unit].filter(Boolean).join(" "),
      result: marker.result,
      unit: marker.unit,
      normal_range: marker.normalRange,
      refLow: marker.refLow,
      refHigh: marker.refHigh,
      status: marker.status ?? "unknown",
      explanation: marker.explanation,
      advice: marker.advice,
    };
  });
  const abnormalMarkers = markers
    .filter((marker) => ["low", "high", "critical"].includes(marker.status))
    .map((marker) => `${marker.name}: ${marker.value} (${marker.status})`)
    .join(", ");
  const hasUnknown = markers.some((marker) => marker.status === "unknown");

  return {
    title: report.labName ? `${report.labName} - Lab Report` : `Lab Report - ${report.reportDate}`,
    type: "lab_report" as const,
    doctor_name: "",
    hospital_name: report.labName,
    visit_date: report.reportDate,
    diagnosis: [abnormalMarkers, hasUnknown ? "Some results need status review" : ""].filter(Boolean).join("; ") || "All markers normal",
    notes: JSON.stringify({
      _type: "lab_analysis_v1",
      markers,
      summary: report.summary,
      patient_summary: report.patientSummary,
      urgent_attention: report.urgentAttention,
      patient_name: report.patientName,
      lab_name: report.labName,
      report_date: report.reportDate,
    }),
    tags: ["lab", "ai-analyzed"],
  };
}

export function buildBiomarkerReadings(report: ReviewedLabReport, memberId: string, healthRecordId: string) {
  return report.markers.map((marker) => ({
    memberId,
    healthRecordId,
    reportDate: new Date(`${report.reportDate}T00:00:00.000Z`),
    labName: report.labName || null,
    canonicalName: normalizeBiomarkerName(marker.canonicalName),
    originalName: marker.originalName,
    ...parseBiomarkerValue(marker.result),
    unit: marker.unit || null,
    refLow: marker.refLow,
    refHigh: marker.refHigh,
    status: marker.status,
  }));
}
