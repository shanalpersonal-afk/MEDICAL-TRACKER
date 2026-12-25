import { z } from "zod";

export const DIAGNOSTIC_REPORT_TYPES = ["Ultrasound", "ECG", "Echocardiogram", "X-Ray", "CT/MRI", "Eye Checkup", "Other diagnostic report"] as const;

export const DIAGNOSTIC_SPECIALTIES = [
  "General Physician", "Cardiology", "Diabetes & Endocrinology", "Dermatology", "Orthopedics",
  "Eye (Ophthalmology)", "ENT", "Dental", "Gynecology", "Pediatrics", "Gastroenterology",
  "Neurology", "Urology", "Nephrology", "Pulmonology", "Other",
] as const;

const measurementSchema = z.object({
  name: z.string().trim().min(1).max(200),
  value: z.number().finite(),
  unit: z.string().trim().max(60).default(""),
});
export type DiagnosticMeasurement = z.infer<typeof measurementSchema>;

// Both extraction routes use the same labels and numeric measurement format.
export const diagnosticExtractionInstructions = `Choose the relevant clinical specialty from: ${DIAGNOSTIC_SPECIALTIES.join(", ")}. Use Cardiology for ECG and Echo, Eye (Ophthalmology) for eye reports, Urology for USG KUB, and General Physician for a general abdominal scan. For other scans use the body region and stated clinical context. Use Other when unclear.
Include key printed numeric measurements as an array of {"name":"LVEF","value":60,"unit":"%"} objects. Include the site or side in the name when relevant, such as left eye IOP. Keep the printed units, use an empty string for an absent unit, and preserve qualifiers and ranges in keyFindings. Never estimate values or copy reference limits. Return [] if none are printed.`;

// Older clients and incomplete pages may omit the specialty.
export function inferDiagnosticSpecialty(report: {
  reportType: string | null;
  keyFindings?: string[];
  impression?: string | null;
  measurements?: DiagnosticMeasurement[];
}): typeof DIAGNOSTIC_SPECIALTIES[number] {
  if (report.reportType === "ECG" || report.reportType === "Echocardiogram") return "Cardiology";
  if (report.reportType === "Eye Checkup") return "Eye (Ophthalmology)";
  const text = [
    report.impression,
    ...(report.keyFindings ?? []),
    ...(report.measurements ?? []).map((item) => item.name),
  ].join(" ");
  if (/\b(kub|ureter|ureteric|urinary bladder|prostate|renal calculi)\b/i.test(text)) return "Urology";
  if (/\b(chest|lung|lungs|pulmonary|pleural)\b/i.test(text)) return "Pulmonology";
  if (/\b(brain|cerebral|intracranial)\b/i.test(text)) return "Neurology";
  if (/\b(fracture|joint|knee|shoulder|spine)\b/i.test(text)) return "Orthopedics";
  return report.reportType === "Ultrasound" ? "General Physician" : "Other";
}

// Repeated page headers can contain the same measurement. Keep distinct values and sides.
export function mergeDiagnosticMeasurements(...groups: (DiagnosticMeasurement[] | undefined)[]) {
  const measurements = new Map<string, DiagnosticMeasurement>();
  for (const group of groups) {
    for (const item of group ?? []) {
      const key = JSON.stringify([item.name.toLowerCase(), item.value, item.unit]);
      measurements.set(key, item);
    }
  }
  return [...measurements.values()];
}

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
});

export const diagnosticReportSchema = z.object({
  reportType: z.enum(DIAGNOSTIC_REPORT_TYPES),
  reportDate: dateSchema,
  facilityName: z.string().trim().max(300),
  specialty: z.enum(DIAGNOSTIC_SPECIALTIES).optional(),
  measurements: z.array(measurementSchema).max(100).optional(),
  keyFindings: z.array(z.string().trim().min(1).max(2000)).max(100),
  impression: z.string().trim().max(10000),
});

export type DiagnosticReport = z.infer<typeof diagnosticReportSchema>;

export const extractedDiagnosticReportSchema = diagnosticReportSchema.extend({
  reportType: z.enum(DIAGNOSTIC_REPORT_TYPES).nullable().catch(null),
  reportDate: dateSchema.nullable().catch(null),
  facilityName: z.string().trim().max(300).nullable(),
  specialty: z.enum(DIAGNOSTIC_SPECIALTIES).nullish().catch(null),
  measurements: z.array(z.unknown()).catch([]).transform((items) => items.flatMap((item) => {
    const parsed = measurementSchema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  })),
  impression: z.string().trim().max(10000).nullable(),
  continuesPreviousPage: z.boolean().default(false),
}).transform((report) => ({
  ...report,
  specialty: report.specialty && report.specialty !== "Other" ? report.specialty : inferDiagnosticSpecialty(report),
  measurements: mergeDiagnosticMeasurements(report.measurements),
}));

export type ExtractedDiagnosticReport = z.infer<typeof extractedDiagnosticReportSchema>;
