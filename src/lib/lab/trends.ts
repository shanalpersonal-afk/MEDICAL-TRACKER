import type { BiomarkerReading } from "@prisma/client";
import { z } from "zod";
import { normalizeMarkerName } from "./normalize";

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

// The clinical mapping retains eight core panels, plus urine, hormones and miscellaneous.
// These 11 panels keep specimen-specific urine tests away from blood tests.
// Primary markers are listed separately so they appear first within each panel.
const clinicalPanelDefinitions = [
  {
    name: "Blood & Immunity (CBC)",
    shortName: "Blood & Immunity",
    primary: [
      "Hemoglobin", "WBC", "Platelets", "RBC Count", "Total Leukocyte Count", "Total Leucocyte Count",
      "TLC", "White Blood Cell Count", "White Blood Cells", "Red Blood Cells",
    ],
    secondary: [
      "PCV / Hematocrit", "PCV", "MCV", "MCH", "MCHC", "RDW", "RDW-SD", "RDW-CV", "Red Cell Distribution Width CV",
      "Red Cell Distribution Width SD", "MPV", "PDW", "PCT", "Absolute Neutrophil Count",
      "Absolute Lymphocyte Count", "Absolute Monocyte Count", "Absolute Eosinophil Count",
      "Absolute Basophil Count", "Neutrophils %", "Lymphocytes %", "Monocytes %", "Eosinophils %",
      "Basophils %", "Differential Leukocyte Count", "Reticulocyte Count", "Platelet Large Cell Ratio",
      "P-LCR", "P-LCC", "Platelet Large Cell Count", "Mentzer Index", "Neutrophil Lymphocyte Ratio",
      "NLR", "Immature Granulocytes", "Immature Granulocytes %", "Absolute Immature Granulocyte Count",
      "Nucleated Red Blood Cells", "Nucleated Red Blood Cells %", "Peripheral Blood Smear", "Reticulocyte",
      "Immature Granulocyte Percentage", "Basophils Percentage", "Eosinophils Percentage", "Lymphocytes Percentage", "Monocytes Percentage", "Neutrophils Percentage", "Polymorphs", "Lymphocyte %", "Monocyte %", "Eosinophil %", "Basophil %", "Neutrophil %",
    ],
  },
  {
    name: "Blood Sugar (Glycemic)",
    shortName: "Blood Sugar",
    primary: [
      "HbA1c", "Fasting Glucose", "Postprandial Glucose", "Random Glucose", "Blood Glucose", "Glucose",
      "Glucose (Fasting)", "Fasting Blood Glucose", "Fasting Plasma Glucose (FPG)", "FPG",
      "HbA1c (NGSP)", "HbA1c (IFCC)", "Postprandial Blood Sugar", "Postprandial Blood Glucose",
    ],
    secondary: [
      "Mean Blood Glucose", "Average Blood Glucose", "Estimated Average Blood Glucose", "Fructosamine",
      "Insulin", "Fasting Insulin", "HOMA-IR", "C-Peptide",
    ],
  },
  {
    name: "Cholesterol & Heart (Lipids)",
    shortName: "Lipids",
    primary: [
      "LDL", "Triglycerides", "HDL", "Total Cholesterol", "Apolipoprotein B", "ApoB", "Lipoprotein(a)",
      "Lp(a)", "LDL Cholesterol Calculated", "LDL Cholesterol Direct", "HDL Cholesterol Direct",
    ],
    secondary: [
      "VLDL", "Non-HDL", "Cholesterol / HDL Ratio", "LDL/HDL Ratio", "HDL/LDL Ratio", "TC/HDL Ratio",
      "TG/HDL Ratio", "Apolipoprotein A1", "ApoA1", "Trig / HDL Ratio", "ApoB/ApoA1 Ratio", "Total Cholesterol HDL Ratio",
      "TC/HDL", "LDL/HDL", "Cholesterol HDL Ratio", "Non-HDL-C",
    ],
  },
  {
    name: "Thyroid",
    shortName: "Thyroid",
    primary: [
      "TSH", "Free T4", "Free T3", "TSH Ultrasensitive", "TSH 3rd Generation",
    ],
    secondary: [
      "Total Triiodothyronine", "T3", "T4", "Anti-TPO", "Thyroid Peroxidase Antibody", "Anti-Thyroglobulin", "Thyroglobulin",
      "TSH Receptor Antibody",
    ],
  },
  {
    name: "Liver Function (LFT)",
    shortName: "Liver",
    primary: [
      "ALT", "AST", "Bilirubin", "Total Bilirubin", "ALP", "GGT", "Albumin",
    ],
    secondary: [
      "Direct Bilirubin", "Indirect Bilirubin", "Total Protein", "Globulin", "Albumin Globulin Ratio",
      "A/G Ratio", "A:G", "Albumin/Globulin", "AST/ALT Ratio", "SGOT/SGPT Ratio",
    ],
  },
  {
    name: "Kidney & Electrolytes (KFT)",
    shortName: "Kidney & Electrolytes",
    primary: [
      "Creatinine", "eGFR", "Urea", "Sodium", "Potassium", "Uric Acid", "Blood Urea Nitrogen",
      "eGFR CKD-EPI",
    ],
    secondary: [
      "Chloride", "Calcium", "Ionized Calcium", "Phosphorus", "Phosphate", "Bicarbonate", "CO2",
      "BUN/Creatinine Ratio", "BUN/Creatinine", "Urea/Creatinine Ratio", "Urea/Creatinine",
      "Cystatin C", "Anion Gap",
    ],
  },
  {
    name: "Vitamins & Minerals",
    shortName: "Vitamins & Minerals",
    primary: [
      "Vitamin D", "Vitamin B12", "25-OH Vitamin D Total", "25 Hydroxy Vitamin D Total",
      "Vitamin D (25-OH)", "Vitamin B12 (Cobalamin)", "Ferritin", "Iron", "Folate", "Folic Acid",
      "Magnesium",
    ],
    secondary: [
      "TIBC", "UIBC", "Unsaturated Iron Binding Capacity", "Transferrin", "Transferrin Saturation",
      "Iron Saturation", "Transferrin Saturation %", "Vitamin A", "Vitamin B1", "Vitamin B6",
      "Vitamin B Complex Profile", "Vitamin B1/Thiamin", "Vitamin B2/Riboflavin", "Vitamin B3/Nicotinic Acid",
      "Vitamin B5/Pantothenic", "Vitamin B6/P5P", "Vitamin B7/Biotin", "Vitamin C", "Vitamin E", "Vitamin K", "Zinc", "Copper", "Selenium",
    ],
  },
  {
    name: "Inflammation & Autoimmune",
    shortName: "Inflammation",
    primary: [
      "CRP", "C-Reactive Protein", "hs-CRP", "High Sensitivity CRP",
      "High Sensitivity C-Reactive Protein", "ESR", "ESR (Westergren)", "ESR , Erythrocyte Sedimentation Rate",
      "Erythrocyte Sedimentation Rate", "Rheumatoid Factor", "RF", "ANA", "Antinuclear Antibody",
    ],
    secondary: [
      "Anti-CCP", "Anti CCP Antibody", "Anti-dsDNA", "Complement C3", "Complement C4", "Procalcitonin",
      "ASO", "Antistreptolysin O",
    ],
  },
  {
    name: "Urine Routine & Microscopy",
    shortName: "Urine Routine",
    primary: [],
    secondary: [
      "Pus Cells", "Puscells", "Pus Ceils", "Epithelial Cells", "Epithelialcells", "Specific Gravity", "Sp. Gravity",
      "Appearance", "Colour", "Color", "Bacteria", "Crystals", "Casts", "Ketone", "Ketones", "Ketone Bodies",
      "Leucocyte Esterase", "Leukocyte Esterase", "Leucocytes", "Nitrite", "Nitrites", "Nitrates", "Mucus",
      "pH", "pH Reaction", "Yeast", "Urobilinogen", "Urobiiinogen", "Bile Pigment", "Bile Salts", "Bile Salt",
      "Biie Pigment", "RBCs", "Volume", "Sugar",
    ],
  },
  {
    name: "Hormones & Special Tests",
    shortName: "Hormones & Special Tests",
    primary: [],
    secondary: [
      "FSH", "Follicle Stimulating Hormone", "LH", "Luteinising Hormone", "Luteinizing Hormone",
      "Prolactin", "PRL", "Testosterone", "Estradiol", "Progesterone", "Cortisol", "DHEA-S",
      "PSA", "Total PSA", "Prostate Specific Antigen", "CA-125", "Beta HCG", "Parathyroid Hormone", "PTH",
    ],
  },
  {
    name: "Other / Miscellaneous",
    shortName: "Other",
    primary: [],
    secondary: [],
  },
] as const;

export type BiomarkerClinicalPanel = (typeof clinicalPanelDefinitions)[number]["name"];
export const BIOMARKER_CLINICAL_PANELS = clinicalPanelDefinitions.map(({ name, shortName }) => ({ name, shortName }));

const clinicalPanelByMarker = new Map<string, { panel: BiomarkerClinicalPanel; isHeadlineDriver: boolean }>();
for (const { name, primary, secondary } of clinicalPanelDefinitions) {
  for (const marker of primary) clinicalPanelByMarker.set(normalizeMarkerName(marker), { panel: name, isHeadlineDriver: true });
  for (const marker of secondary) clinicalPanelByMarker.set(normalizeMarkerName(marker), { panel: name, isHeadlineDriver: false });
}

export function getBiomarkerClinicalPanel(canonicalName: string): BiomarkerClinicalPanel {
  // Check urine context before stripping specimen labels from blood analytes.
  if (/\b(?:urine|urinary)\b|\buri\./i.test(canonicalName)) return "Urine Routine & Microscopy";
  if (/^protein[.\s]*$/i.test(canonicalName.trim())) return "Other / Miscellaneous";
  if (/\bprotein\b.*\bserum\b|\bserum\b.*\bprotein\b/i.test(canonicalName)) return "Liver Function (LFT)";
  return clinicalPanelByMarker.get(normalizeMarkerName(canonicalName))?.panel ?? "Other / Miscellaneous";
}

export function isBiomarkerHeadlineDriver(canonicalName: string): boolean {
  return clinicalPanelByMarker.get(normalizeMarkerName(canonicalName))?.isHeadlineDriver ?? false;
}

export interface ClassifiedBiomarker {
  name: string;
  clinicalPanel: BiomarkerClinicalPanel;
  isHeadlineDriver: boolean;
  readings: SavedBiomarkerReading[];
  latest: SavedBiomarkerReading;
  previous: SavedBiomarkerReading | null;
  latestReportDate: string;
  previousReportDate: string | null;
  status: BiomarkerReadingStatus;
  delta: number | null;
  deltaPercent: number | null;
}

export function groupBiomarkersByClinicalPanel(markers: ClassifiedBiomarker[]) {
  return BIOMARKER_CLINICAL_PANELS.map(({ name, shortName }) => ({
    name,
    shortName,
    markers: markers.filter((marker) => marker.clinicalPanel === name)
      .sort((a, b) => Number(b.isHeadlineDriver) - Number(a.isHeadlineDriver) || a.name.localeCompare(b.name)),
  })).filter((panel) => panel.markers.length > 0);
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
    const marker: ClassifiedBiomarker = {
      name, readings, latest, previous, status, delta, deltaPercent,
      clinicalPanel: getBiomarkerClinicalPanel(latest.canonicalName),
      isHeadlineDriver: isBiomarkerHeadlineDriver(latest.canonicalName),
      latestReportDate: latest.reportDate,
      previousReportDate: previous?.reportDate ?? null,
    };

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
