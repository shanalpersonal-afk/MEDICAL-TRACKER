// Keep Gemini, the save endpoint and the review form on the same list.
export const prescriptionSpecialties = [
  "General Physician",
  "Cardiology",
  "Diabetes & Endocrinology",
  "Dermatology",
  "Orthopedics",
  "Eye (Ophthalmology)",
  "ENT",
  "Dental",
  "Gynecology",
  "Pediatrics",
  "Gastroenterology",
  "Neurology",
  "Urology",
  "Nephrology",
  "Pulmonology",
  "Other",
] as const;

export type PrescriptionSpecialty = typeof prescriptionSpecialties[number];

export function normalizePrescriptionSpecialty(value: unknown): PrescriptionSpecialty {
  if (typeof value !== "string") return "Other";
  const label = value.trim().toLowerCase();
  return prescriptionSpecialties.find((specialty) => specialty.toLowerCase() === label) ?? "Other";
}
