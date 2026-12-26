import { z } from "zod";
import { normalizeBaselineEntries, type MedicalBaseline } from "../../medical-baseline";

const baselineList = z.array(z.string()).transform(normalizeBaselineEntries);
export const baselineFields = z.object({
  allergies: baselineList.optional(),
  chronicConditions: baselineList.optional(),
  pastSurgeries: baselineList.optional(),
}).strict();

export function baselineUpdate(fields: Partial<MedicalBaseline>) {
  // Older clients read chronic_conditions. Mirror explicit changes, including removals.
  return { ...fields, chronic_conditions: fields.chronicConditions };
}
