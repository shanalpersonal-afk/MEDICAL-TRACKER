import { z } from "zod";

export const DIAGNOSTIC_REPORT_TYPES = ["Ultrasound", "ECG", "Echocardiogram", "X-Ray", "CT/MRI", "Eye Checkup", "Other diagnostic report"] as const;

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
});

export const diagnosticReportSchema = z.object({
  reportType: z.enum(DIAGNOSTIC_REPORT_TYPES),
  reportDate: dateSchema,
  facilityName: z.string().trim().max(300),
  keyFindings: z.array(z.string().trim().min(1).max(2000)).max(100),
  impression: z.string().trim().max(10000),
});

export type DiagnosticReport = z.infer<typeof diagnosticReportSchema>;

export const extractedDiagnosticReportSchema = diagnosticReportSchema.extend({
  reportType: z.enum(DIAGNOSTIC_REPORT_TYPES).nullable().catch(null),
  reportDate: dateSchema.nullable().catch(null),
  facilityName: z.string().trim().max(300).nullable(),
  impression: z.string().trim().max(10000).nullable(),
  continuesPreviousPage: z.boolean().default(false),
});

export type ExtractedDiagnosticReport = z.infer<typeof extractedDiagnosticReportSchema>;
