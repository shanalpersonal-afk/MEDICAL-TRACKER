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

export type LinkedTest = {
  linkedRecordId: string;
  linkedRecordTitle: string;
  linkedRecordDate: string;
};

export type PendingAdvisedTest = { sourceRecordId: string; test: string; visitDate: string };

// Older visits only have completedTests. Ignore malformed links and keep their completion state.
export function readTestChecklist(structuredData: unknown) {
  const data = readStructuredData(structuredData);
  const completedTests = readClinicalList(data.completedTests);
  const linkedTests: Record<string, LinkedTest> = Object.create(null);
  for (const [name, value] of Object.entries(readStructuredData(data.linkedTests))) {
    const { linkedRecordId, linkedRecordTitle, linkedRecordDate } = readStructuredData(value);
    if (typeof linkedRecordId === "string" && linkedRecordId &&
        typeof linkedRecordTitle === "string" && typeof linkedRecordDate === "string") {
      linkedTests[name] = { linkedRecordId, linkedRecordTitle, linkedRecordDate };
    }
  }
  return { completedTests, linkedTests };
}

export function isLinkableReport(record: Parameters<typeof timelineCategory>[0] & {
  fileUrl?: string | null;
  image_urls?: string[];
}) {
  const category = timelineCategory(record);
  return category === "Labs" || category === "Scans" || (category === "Other" &&
    (record.tags.includes("medical_report_attachment") || !!record.fileUrl || !!record.image_urls?.length));
}

// Match common abbreviations to report types, with extra weight for a specific test name.
const reportKeywords = [
  /\b(?:usg|ultrasound|ultrasonography|sonography)\b/i,
  /\b(?:urine|urinalysis|urinary)\b/i,
  /\b(?:ecg|ekg|electrocardiogram)\b/i,
  /\b(?:echo|echocardiogram|echocardiography)\b/i,
  /\b(?:x[ -]?ray|radiograph)\b/i,
  /\b(?:cbc|complete blood count|haemogram|hemogram)\b/i,
  /\b(?:hba1c|a1c|glycated haemoglobin|glycated hemoglobin)\b/i,
  /\b(?:lipid|cholesterol|triglycerides)\b/i,
  /\b(?:lft|liver function|sgpt|sgot)\b/i,
  /\b(?:kft|rft|renal function|kidney function|creatinine)\b/i,
  /\b(?:thyroid|tsh)\b/i,
  /\bmri\b/i,
  /\bct\b/i,
];

export function advisedTestMatchScore(test: string, reportText: string) {
  const name = test.trim().toLowerCase();
  const report = reportText.toLowerCase();
  if (name.length >= 3 && report.includes(name)) return 3;
  return reportKeywords.some((keyword) => keyword.test(name) && keyword.test(report)) ? 2 : 0;
}

export function reportMatchScore(test: string, record: { title: string; structuredData?: unknown; fileName?: string | null }) {
  const data = readStructuredData(record.structuredData);
  const details = [record.title, data.reportType, data.panelNames, data.keyFindings, data.impression].join(" ");
  // Combined reports share a file name, so the section's own findings take precedence.
  return advisedTestMatchScore(test, details) || (advisedTestMatchScore(test, record.fileName ?? "") ? 1 : 0);
}
