import { z } from "zod";

export const SUGAR_TYPES = ["fasting_sugar", "pp_sugar", "random_sugar"] as const;
export const SCALAR_VITAL_TYPES = [...SUGAR_TYPES, "weight", "pulse", "spo2"] as const;
export const STORED_VITAL_TYPES = ["bp", ...SCALAR_VITAL_TYPES, "sugar"];

export type ScalarVitalType = typeof SCALAR_VITAL_TYPES[number];
export type VitalType = "bp" | ScalarVitalType | "sugar";

export const VITAL_CONFIG = {
  bp: { label: "Blood pressure", unit: "mmHg" },
  fasting_sugar: { label: "Fasting", unit: "mg/dL", min: 1, max: 1500, key: "glucose" },
  pp_sugar: { label: "Post-meal (PP)", unit: "mg/dL", min: 1, max: 1500, key: "glucose" },
  random_sugar: { label: "Random", unit: "mg/dL", min: 1, max: 1500, key: "glucose" },
  sugar: { label: "Timing unspecified", unit: "mg/dL", key: "glucose" },
  weight: { label: "Weight", unit: "kg", min: 0.1, max: 500, key: "weight" },
  pulse: { label: "Pulse", unit: "bpm", min: 1, max: 350, key: "pulse" },
  spo2: { label: "SpO₂", unit: "%", min: 1, max: 100, key: "spo2" },
} as const;

const commonFields = {
  id: z.string().uuid().optional(),
  recordedAt: z.string().datetime({ offset: true }).optional(),
  notes: z.string().trim().max(240, "Keep the note to 240 characters or fewer.").optional(),
};

// Broad entry bounds catch typing mistakes while accepting unusually high or low readings.
export const vitalInputSchema = z.discriminatedUnion("type", [
  z.object({
    ...commonFields,
    type: z.literal("bp"),
    systolic: z.number().int().min(1).max(350),
    diastolic: z.number().int().min(1).max(250),
  }),
  z.object({
    ...commonFields,
    type: z.enum(SCALAR_VITAL_TYPES),
    value: z.number().finite(),
  }),
]).superRefine((reading, context) => {
  if (reading.type === "bp") {
    if (reading.diastolic >= reading.systolic) {
      context.addIssue({ code: "custom", path: ["diastolic"], message: "Diastolic must be lower than systolic." });
    }
    return;
  }
  const config = VITAL_CONFIG[reading.type];
  if (reading.value < config.min || reading.value > config.max) {
    context.addIssue({ code: "custom", path: ["value"], message: `Enter ${config.label.toLowerCase()} between ${config.min} and ${config.max} ${config.unit}.` });
  }
});

export type VitalInput = z.infer<typeof vitalInputSchema>;

type ReadingDetails = { id: string; recordedAt: string; unit: string; notes: string | null };
export type VitalReading = ReadingDetails & (
  | { type: "bp"; value: { systolic: number; diastolic: number } }
  | { type: Exclude<VitalType, "bp">; value: number }
);

// Store both BP values together in the existing JSON field, so a reading is atomic.
export function createMetricValue(reading: VitalInput): Record<string, number | string> {
  const config = VITAL_CONFIG[reading.type];
  if (reading.type === "bp") return { systolic: reading.systolic, diastolic: reading.diastolic, unit: config.unit };
  return { [VITAL_CONFIG[reading.type].key]: reading.value, unit: config.unit };
}

function readNumericValue(value: unknown): number | null {
  const number = typeof value === "string" && value.trim() ? Number(value) : value;
  return typeof number === "number" && Number.isFinite(number) && number > 0 ? number : null;
}

// Older HealthMetric rows use objects such as {systolic, diastolic} and {weight}.
// The original sugar type does not specify fasting or post-meal timing.
export function normalizeVitalReading(metric: { id: string; type: string; value: unknown; recorded_at: string; notes: string | null }): VitalReading | null {
  if (!STORED_VITAL_TYPES.includes(metric.type)) return null;
  const type = metric.type as VitalType;
  const recordedAt = new Date(metric.recorded_at);
  if (!Number.isFinite(recordedAt.getTime())) return null;
  const unit = VITAL_CONFIG[type].unit;
  const data = metric.value && typeof metric.value === "object" && !Array.isArray(metric.value)
    ? metric.value as Record<string, unknown> : null;
  if (data?.unit && data.unit !== unit) return null;
  const details = { id: metric.id, recordedAt: recordedAt.toISOString(), notes: metric.notes, unit };
  if (type === "bp") {
    const systolic = readNumericValue(data?.systolic);
    const diastolic = readNumericValue(data?.diastolic);
    return systolic !== null && diastolic !== null ? { ...details, type, value: { systolic, diastolic } } : null;
  }
  const storedValue = data ? data[VITAL_CONFIG[type].key] ?? data.value : metric.value;
  let value = readNumericValue(storedValue);
  if (data && storedValue === undefined) {
    // Older scalar readings may use a different field name. Only accept an unambiguous value.
    const candidates = Object.entries(data)
      .filter(([key]) => key !== "unit")
      .map(([, value]) => readNumericValue(value))
      .filter((value): value is number => value !== null);
    if (candidates.length === 1) value = candidates[0];
  }
  return value !== null ? { ...details, type, value } : null;
}
