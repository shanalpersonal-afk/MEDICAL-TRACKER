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

export type BiomarkerReadingStatus = "critical" | "high" | "low" | "normal" | "unknown";
export type BiomarkerPriority = "needsAttention" | "degraded" | "improved" | "stable";

export interface ClassifiedBiomarker {
  name: string;
  readings: SavedBiomarkerReading[];
  latest: SavedBiomarkerReading;
  previous: SavedBiomarkerReading | null;
  status: BiomarkerReadingStatus;
  delta: number | null;
  deltaPercent: number | null;
}

export function getBiomarkerReadingStatus(reading: SavedBiomarkerReading): BiomarkerReadingStatus {
  if (reading.status === "critical") return "critical";
  if (reading.value !== null && Number.isFinite(reading.value)) {
    if (reading.refLow !== null && reading.value < reading.refLow) return "low";
    if (reading.refHigh !== null && reading.value > reading.refHigh) return "high";
  }
  if (reading.status === "high" || reading.status === "low" || reading.status === "normal") return reading.status;
  if (reading.value !== null && Number.isFinite(reading.value) && (reading.refLow !== null || reading.refHigh !== null)) return "normal";
  return "unknown";
}

// Within a two-sided range, distance from its midpoint measures movement toward
// a boundary. With only one limit, movement toward that limit is deterioration.
function distanceTowardReferenceBoundary(value: number, reference: SavedBiomarkerReading): number | null {
  const { refLow, refHigh } = reference;
  if (refLow !== null && refHigh !== null) {
    if (refLow > refHigh) return null;
    return Math.abs(value - (refLow + refHigh) / 2);
  }
  if (refHigh !== null) return value - refHigh;
  if (refLow !== null) return refLow - value;
  return null;
}

export function classifyMemberBiomarkers(groups: MemberTrendData["groups"]): Record<BiomarkerPriority, ClassifiedBiomarker[]> {
  const buckets: Record<BiomarkerPriority, ClassifiedBiomarker[]> = {
    needsAttention: [], degraded: [], improved: [], stable: [],
  };

  for (const [name, history] of Object.entries(groups).sort(([a], [b]) => a.localeCompare(b))) {
    const readings = [...history].sort((a, b) => a.reportDate.localeCompare(b.reportDate)
      || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    const latest = readings.at(-1);
    if (!latest) continue;
    const previous = readings.findLast((reading) => reading.reportDate.slice(0, 10) !== latest.reportDate.slice(0, 10)) ?? null;
    const status = getBiomarkerReadingStatus(latest);

    // Compare the previous report only if both readings are numeric and units match.
    const unit = latest.unit?.trim();
    const latestValue = latest.value;
    const previousValue = previous?.value ?? null;
    const comparable = Boolean(unit && unit === previous?.unit?.trim())
      && latestValue !== null && Number.isFinite(latestValue)
      && previousValue !== null && Number.isFinite(previousValue);
    const delta = comparable ? latestValue - previousValue : null;
    const deltaPercent = delta !== null && previousValue ? (delta / Math.abs(previousValue)) * 100 : null;
    const marker = { name, readings, latest, previous, status, delta, deltaPercent };

    // Abnormal latest readings always take priority, even when improving.
    if (isReadingOutsideReferenceRange(latest)) {
      buckets.needsAttention.push(marker);
      continue;
    }

    let priority: BiomarkerPriority = "stable";
    if (comparable && status === "normal") {
      // Use the same latest reference bounds for both values, so a change in
      // laboratory limits alone does not count as an improvement.
      const before = distanceTowardReferenceBoundary(previousValue, latest);
      const after = distanceTowardReferenceBoundary(latestValue, latest);
      const returnedToRange = (latest.refLow !== null && previousValue < latest.refLow)
        || (latest.refHigh !== null && previousValue > latest.refHigh);
      if (returnedToRange) {
        priority = "improved";
      } else if (before !== null && after !== null && deltaPercent !== null && Math.abs(deltaPercent) > 5 + 1e-9) {
        if (after > before) priority = "degraded";
        if (after < before) priority = "improved";
      }
    }
    // Unassessable readings stay neutral and retain their unknown status for display.
    buckets[priority].push(marker);
  }

  return buckets;
}
