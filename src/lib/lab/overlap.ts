import { z } from "zod";
import { isValidReportDate } from "./review";

export const duplicateModeSchema = z.enum(["update", "skip"]).default("update");
export type DuplicateMode = z.infer<typeof duplicateModeSchema>;

export const sameDayCheckSchema = z.object({
  memberId: z.string().min(1),
  reportDate: z.string().refine(isValidReportDate),
  canonicalNames: z.array(z.string().trim().min(1)).default([]),
  diagnosticReportTypes: z.array(z.string().trim().min(1)).default([]),
});

export type SameDayCheck = z.infer<typeof sameDayCheckSchema>;
export interface SameDayDuplicates {
  biomarkers: { canonicalName: string; value: number | null; valueText: string | null; unit: string | null }[];
  diagnosticReportTypes: string[];
}

export interface ReportSaveSummary {
  addedCount: number;
  updatedCount: number;
  skippedCount: number;
}
