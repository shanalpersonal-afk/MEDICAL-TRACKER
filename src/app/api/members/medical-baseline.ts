export type MedicalBaseline = {
  allergies: string[];
  chronicConditions: string[];
  pastSurgeries: string[];
};

// Preserve the first spelling of each entry and ignore blank input.
export function normalizeBaselineEntries(entries: string[]) {
  const seen = new Set<string>();
  return entries.map(entry => entry.trim()).filter(entry => {
    const key = entry.toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// Older profiles stored conditions exclusively in chronic_conditions.
export function readMedicalBaseline(member: {
  allergies: string[];
  chronic_conditions: string[];
  chronicConditions?: string[];
  pastSurgeries?: string[];
}): MedicalBaseline {
  return {
    allergies: normalizeBaselineEntries(member.allergies),
    chronicConditions: normalizeBaselineEntries(
      member.chronicConditions?.length ? member.chronicConditions : member.chronic_conditions,
    ),
    pastSurgeries: normalizeBaselineEntries(member.pastSurgeries ?? []),
  };
}
