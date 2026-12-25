export const visitTypes = ["prescription", "doctor_visit", "visit", "opd", "outpatient_consultation"];
export const scanTypes = ["diagnostic_report", "scan", "usg", "ecg", "echo", "xray", "x_ray", "eye"];

export function readStructuredData(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function readClinicalList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((item): item is string => typeof item === "string")
    .map((item) => item.trim()).filter(Boolean))];
}

export function timelineCategory(record: { type: string; tags: string[]; structuredData?: unknown }) {
  if (record.type === "lab_report") return "Labs";
  if (record.tags.includes("diagnostic_report") || scanTypes.includes(record.type) ||
      readStructuredData(record.structuredData).reportType) return "Scans";
  return visitTypes.includes(record.type) ? "Visits & Rx" : "Other";
}

export function recordDate(record: { visit_date?: string | null; created_at: string }) {
  const date = record.visit_date?.slice(0, 10);
  return date && /^\d{4}-\d{2}-\d{2}$/.test(date) && !isNaN(Date.parse(date))
    ? date : record.created_at.slice(0, 10);
}
