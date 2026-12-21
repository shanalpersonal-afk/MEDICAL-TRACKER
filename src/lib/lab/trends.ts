import type { BiomarkerReading } from "@prisma/client";
import { z } from "zod";

export const trendSummarySchema = z.object({
  improved: z.array(z.string().trim().min(1)),
  worsened: z.array(z.string().trim().min(1)),
  stable: z.array(z.string().trim().min(1)),
  correlations: z.array(z.string().trim().min(1)),
  doctorQuestions: z.array(z.string().trim().min(1)).min(3).max(5),
  limitations: z.string().trim().min(1),
});

export type TrendSummary = z.infer<typeof trendSummarySchema>;

export type SavedBiomarkerReading = Omit<BiomarkerReading, "reportDate" | "createdAt"> & {
  reportDate: string;
  createdAt: string;
};

export interface MemberTrendData {
  groups: Record<string, SavedBiomarkerReading[]>;
  readingCount: number;
  insight: {
    summary: TrendSummary;
    updatedAt: string;
    readingCount: number;
    isStale: boolean;
  } | null;
}

export function isReadingOutsideReferenceRange(reading: SavedBiomarkerReading): boolean {
  if (reading.value !== null && (
    (reading.refLow !== null && reading.value < reading.refLow) ||
    (reading.refHigh !== null && reading.value > reading.refHigh)
  )) return true;
  return ["low", "high", "critical"].includes(reading.status ?? "");
}
