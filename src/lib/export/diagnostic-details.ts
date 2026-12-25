import type { HealthRecord } from "@/lib/db/schema";

export function readDiagnosticDetails(record: HealthRecord): { reportType: string; keyFindings: string[]; impression: string } | null {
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
