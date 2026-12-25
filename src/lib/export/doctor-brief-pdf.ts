import { jsPDF } from "jspdf";
import { VITAL_CONFIG, type VitalReading } from "@/app/api/members/[id]/vitals/vitals-model";
import { readMedicalBaseline, type MedicalBaseline } from "@/app/api/members/medical-baseline";
import type { HealthRecord, Member } from "@/lib/db/schema";
import { classifyMemberBiomarkers, type MemberTrendData } from "@/lib/lab/trends";
import { readDiagnosticDetails } from "./diagnostic-details";

export interface BriefMedicine {
  specialty?: string | null;
  healthRecordId?: string | null;
  durationText?: string;
  visitSummary?: string;
  name: string;
  dosage: string;
  frequency: string;
  doctorName: string;
  prescribedDate: string;
  courseType: string;
  isActive: boolean;
}

export function classifyBriefMarkers(trends: MemberTrendData) {
  return classifyMemberBiomarkers(trends.groups);
}

export type BriefRecord = HealthRecord & { specialty?: string | null };

type DoctorBrief = {
  member: Member & Partial<MedicalBaseline>;
  medicines: BriefMedicine[];
  records: BriefRecord[];
} & (
  | { specialty?: never; vitals: VitalReading[]; triage: ReturnType<typeof classifyBriefMarkers>; insight: MemberTrendData["insight"] }
  | { specialty: string; triage?: ReturnType<typeof classifyBriefMarkers> }
);

function formatDate(value?: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return date.toLocaleDateString("en-GB", {
    day: "numeric", month: "short", year: "numeric",
    timeZone: value.includes("T") ? undefined : "UTC",
  });
}

function patientAge(birthDate: string | null | undefined, today: string) {
  if (!birthDate || !formatDate(birthDate) || birthDate.slice(0, 10) > today) return "Unknown";
  const years = Number(today.slice(0, 4)) - Number(birthDate.slice(0, 4));
  return years - Number(today.slice(5) < birthDate.slice(5, 10));
}

// Only tagged visits, prescriptions and diagnostics belong in the focused history.
function isVisitRecord(record: BriefRecord) {
  if (record.is_deleted) return false;
  if (record.type === "prescription" || record.tags.includes("diagnostic_report")) return true;
  return record.type === "other" && !record.tags.includes("medical_report_attachment") &&
    Boolean(record.visit_date || record.doctor_name || record.diagnosis || readDiagnosticDetails(record));
}

export function getBriefSpecialties(records: BriefRecord[], medicines: BriefMedicine[]) {
  const specialties = new Set<string>();
  for (const item of [...records.filter(isVisitRecord), ...medicines]) {
    if (item.specialty?.trim()) specialties.add(item.specialty.trim());
  }
  return [...specialties].sort((a, b) => a.localeCompare(b));
}

export function createDoctorBriefPdf(brief: DoctorBrief) {
  const { member, medicines, records, specialty, triage } = brief;
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const now = new Date();
  const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map(value => String(value).padStart(2, "0")).join("-");
  const name = member.name.trim().replace(/[\\/:*?"<>|\s]+/g, "-") || "Member";
  const focus = specialty?.replace(/[\\/:*?"<>|\s]+/g, "-");
  const filename = `${name}-${focus || "Health"}-Brief-${today}.pdf`;
  const margin = 36;
  const width = doc.internal.pageSize.getWidth() - margin * 2;
  const bottom = doc.internal.pageSize.getHeight() - margin;
  let y = margin;

  // Keep headings with the first line and split long paragraphs at line boundaries.
  function ensurePageSpace(height: number) {
    if (y + height <= bottom) return;
    doc.addPage();
    y = margin;
  }

  function writeText(value: string, size = 10, bold = false, color = "#223444") {
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.setFontSize(size);
    doc.setTextColor(color);
    const lines: string[] = doc.splitTextToSize(value, width);
    for (const line of lines) {
      ensurePageSpace(size + 4);
      doc.text(line, margin, y + size);
      y += size + 4;
    }
  }

  function section(title: string) {
    ensurePageSpace(50);
    y += 10;
    doc.setDrawColor("#c8d9d8");
    doc.line(margin, y, margin + width, y);
    y += 4;
    writeText(title, 13, true, "#09665f");
  }

  // Both brief formats show the same history before any specialty filtering.
  function writeMedicalBaseline() {
    const { allergies, chronicConditions, pastSurgeries } = readMedicalBaseline(member);
    section("Medical Baseline");
    if (allergies.length) {
      writeText(`Allergies: ${allergies.join(", ")}`, 11, true, "#b42318");
    } else {
      writeText("No known allergies reported");
    }
    if (chronicConditions.length) writeText(`Chronic Conditions: ${chronicConditions.join(", ")}`);
    if (pastSurgeries.length) writeText(`Past Surgeries: ${pastSurgeries.join(", ")}`);
  }

  // Wrap each column independently and keep short rows together across page breaks.
  function writeRow(cells: string[], columnWidths: number[], heading = false) {
    const size = heading ? 9 : 10;
    doc.setFont("helvetica", heading ? "bold" : "normal");
    doc.setFontSize(size);
    doc.setTextColor(heading ? "#536579" : "#223444");
    const columns: string[][] = cells.map((cell, index) => doc.splitTextToSize(cell, columnWidths[index] - 6));
    const lineCount = Math.max(...columns.map(lines => lines.length));
    const lineHeight = size + 3;
    const height = lineCount * lineHeight + 4;
    if (height <= bottom - margin) ensurePageSpace(height);
    for (let line = 0; line < lineCount; line++) {
      ensurePageSpace(lineHeight);
      let x = margin;
      columns.forEach((lines, index) => {
        if (lines[line]) doc.text(lines[line], x, y + size);
        x += columnWidths[index];
      });
      y += lineHeight;
    }
    y += 4;
  }

  // Drug safety depends on every active long-term medicine, across all specialties.
  function writeMedicationSafetyBox(active: BriefMedicine[]) {
    const title = "Active Long-Term Medications (All Specialties — For Drug Safety)";
    const padding = 10;
    const lines: string[] = [];
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    for (const medicine of active) {
      const description = [medicine.name, medicine.dosage, medicine.frequency?.replaceAll("_", " ")]
        .filter(Boolean).join("  ·  ");
      lines.push(...doc.splitTextToSize(description, width - 2 * padding));
    }
    if (!lines.length) lines.push("None recorded");

    // Repeat the safety heading if a long medication list spans pages.
    let offset = 0;
    while (offset < lines.length) {
      const overhead = 34;
      ensurePageSpace(overhead + 13);
      const count = Math.min(lines.length - offset, Math.floor((bottom - y - overhead) / 13));
      const height = overhead + count * 13;
      doc.setFillColor("#edf7f5");
      doc.setDrawColor("#a4ccc6");
      doc.roundedRect(margin, y, width, height, 5, 5, "FD");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(11);
      doc.setTextColor("#09665f");
      doc.text(title, margin + padding, y + 17);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(10);
      doc.setTextColor("#223444");
      for (let index = 0; index < count; index++) {
        doc.text(lines[offset + index], margin + padding, y + 33 + index * 13);
      }
      offset += count;
      y += height;
    }
  }

  function writeFocusedHistory(selectedSpecialty: string) {
    section("Visits, prescriptions and diagnostic records");
    // Filter before joining medicines so unrelated treatment stays out of the history.
    const matchingRecords = records.filter(record =>
      record.specialty?.trim() === selectedSpecialty && isVisitRecord(record)
    );
    const matchingMedicines = medicines.filter(medicine => medicine.specialty?.trim() === selectedSpecialty);
    const visits: { date: string; record?: BriefRecord; medicines: BriefMedicine[] }[] = matchingRecords.map(record => ({
      date: record.visit_date || record.created_at,
      record,
      medicines: matchingMedicines.filter(medicine => medicine.healthRecordId === record.id),
    }));
    // Older and manual entries may have no linked visit.
    const linked = new Set(visits.flatMap(visit => visit.medicines));
    for (const medicine of matchingMedicines) {
      if (!linked.has(medicine)) {
        visits.push({ date: medicine.prescribedDate, medicines: [medicine] });
      }
    }
    visits.sort((a, b) => b.date.localeCompare(a.date));
    if (!matchingRecords.length) writeText("No visit or diagnostic records for this specialty.");
    for (const { date, record, medicines: prescriptions } of visits) {
      const diagnostic = record && readDiagnosticDetails(record);
      const title = diagnostic?.reportType || record?.title || "Prescription";
      const doctor = record?.doctor_name || prescriptions[0]?.doctorName;
      ensurePageSpace(48);
      writeText([formatDate(date) || "Date unknown", title, doctor, record?.hospital_name].filter(Boolean).join("  |  "), 10, true);
      if (diagnostic) {
        writeText(diagnostic.impression || diagnostic.keyFindings.join(". ") || "No impression recorded");
      } else {
        if (record?.diagnosis) writeText(record.diagnosis);
        const notes = record?.notes || prescriptions[0]?.visitSummary;
        if (notes) writeText(notes);
      }
      for (const medicine of prescriptions) {
        writeText([medicine.name, medicine.dosage, medicine.frequency?.replaceAll("_", " "), medicine.durationText]
          .filter(Boolean).join("  ·  "));
      }
      y += 6;
    }
  }

  function writeFlaggedLabPanels(triage: ReturnType<typeof classifyBriefMarkers>) {
    section(specialty ? "Flagged lab panels" : "Flagged lab markers");
    const flagged = [...triage.needsAttention, ...triage.degraded];
    if (!flagged.length) writeText("No flagged markers recorded");
    const panels = new Set(flagged.map(marker => marker.clinicalPanel));
    const labWidths = [115, 110, 78, 100, width - 403];
    for (const panel of panels) {
      ensurePageSpace(60);
      writeText(panel, 10, true, "#09665f");
      writeRow(["Marker", "Latest / date", "Reference", "Status", "Previous / date"], labWidths, true);
      for (const marker of flagged.filter(item => item.clinicalPanel === panel)) {
        const { latest, previous } = marker;
        const range = latest.refLow != null && latest.refHigh != null
          ? `${latest.refLow} - ${latest.refHigh}`
          : latest.refLow != null ? `>= ${latest.refLow}` : latest.refHigh != null ? `<= ${latest.refHigh}` : "-";
        const status = triage.degraded.includes(marker) ? "Degraded" : `Needs attention (${marker.status})`;
        writeRow([
          marker.name,
          `${latest.value ?? latest.valueText ?? "-"} ${latest.unit || ""}\n${formatDate(marker.latestReportDate)}`,
          range, status,
          previous ? `${previous.value ?? previous.valueText ?? "-"} ${previous.unit || ""}\n${formatDate(marker.previousReportDate)}` : "First report",
        ], labWidths);
      }
    }
    return panels;
  }

  function writeFullBrief({ vitals, triage, insight }: Extract<DoctorBrief, { vitals: VitalReading[] }>) {
    // Select the newest measurement for each home vital, including sugar timing.
    section("Latest home vitals");
    const recent = [...vitals].sort((a, b) => Date.parse(b.recordedAt) - Date.parse(a.recordedAt));
    const selected = [
      recent.find(v => v.type === "bp"),
      recent.find(v => v.type === "sugar" || v.type.endsWith("_sugar")),
      recent.find(v => v.type === "weight"),
    ];
    for (const reading of selected) {
      if (!reading) continue;
      const value = reading.type === "bp" ? `${reading.value.systolic}/${reading.value.diastolic}` : reading.value;
      const label = reading.type === "bp" || reading.type === "weight" ? VITAL_CONFIG[reading.type].label : `Blood sugar (${VITAL_CONFIG[reading.type].label})`;
      writeText(`${label}    |    ${value} ${reading.unit}    |    ${formatDate(reading.recordedAt)}`);
    }
    if (!selected.some(Boolean)) writeText("None recorded");

    // Keep normal panels and the cached summary exclusive to the full brief.
    const panels = writeFlaggedLabPanels(triage);
    const remaining = [...triage.improved, ...triage.stable];
    const normalPanels = new Set(remaining.filter(marker => marker.status === "normal").map(marker => marker.clinicalPanel));
    for (const marker of remaining) {
      if (marker.status !== "normal") normalPanels.delete(marker.clinicalPanel);
    }
    for (const panel of panels) normalPanels.delete(panel);
    if (normalPanels.size) {
      const labels = [...normalPanels].map(panel => panel.match(/\(([^)]+)\)/)?.[1] ?? panel.split(/ & | \/ /)[0]);
      writeText(`Normal panels: ${labels.join(", ")}`, 9, false, "#09665f");
    }

    // Read the five newest diagnostic impressions from structured record notes.
    section("Recent scans and diagnostic impressions");
    const scans = records.filter(record => !record.is_deleted)
      .map(record => ({ date: record.visit_date || record.created_at, title: record.title, details: readDiagnosticDetails(record) }))
      .filter(scan => scan.details && /usg|ultrasound|echo|ecg|ekg|x[ -]?ray|eye|ophthalm/i.test(`${scan.details.reportType} ${scan.title}`))
      .sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);
    if (!scans.length) writeText("None recorded");
    for (const { date, details } of scans) {
      if (!details) continue;
      ensurePageSpace(30);
      writeText(`${details.reportType}  |  ${formatDate(date)}`, 10, true);
      writeText(details.impression || details.keyFindings.join(". ") || "No impression recorded");
    }

    // Use saved analysis only and include the informational disclaimer.
    if (insight) {
      section("AI clinical summary");
      const { summary } = insight;
      writeText(`Saved ${formatDate(insight.updatedAt)}${insight.isStale ? " - Records have changed since this analysis." : ""}`, 9, false, "#536579");
      for (const [label, findings] of [
        ["Worsened", summary.worsened],
        ["Improved", summary.improved],
        ["Stable", summary.stable],
        ["Patterns", summary.correlations],
        ["Limitations", [summary.limitations]],
      ] as const) {
        if (findings.some(Boolean)) writeText(`${label}: ${findings.filter(Boolean).join(" ")}`);
      }
    }
  }

  // Patient identity and the local date of export.
  if (specialty) {
    writeText(`${specialty} Visit Brief — ${member.name}`, 18, true, "#09665f");
  } else {
    writeText("DOCTOR VISIT BRIEF", 10, true, "#09665f");
    writeText(member.name, 21, true);
  }
  writeText(`Age ${patientAge(member.date_of_birth, today)}    |    Blood group ${member.blood_group || "Unknown"}    |    Generated ${formatDate(today)}`);
  writeMedicalBaseline();

  const active = medicines.filter(med => med.isActive && med.courseType === "long_term");
  if (brief.specialty !== undefined) {
    y += 10;
    writeMedicationSafetyBox(active);
    writeFocusedHistory(brief.specialty);
    if (triage) writeFlaggedLabPanels(triage);
  } else {
    section("Active long-term medicines");
    if (!active.length) writeText("None recorded");
    const medicineWidths = [150, 86, 112, width - 348];
    if (active.length) writeRow(["Medicine", "Dosage", "Frequency", "Doctor / date"], medicineWidths, true);
    for (const med of active) {
      writeRow([
        med.name, med.dosage || "-", med.frequency?.replaceAll("_", " ") || "-",
        [med.doctorName, formatDate(med.prescribedDate)].filter(Boolean).join(" / ") || "-",
      ], medicineWidths);
    }
    writeFullBrief(brief);
  }

  y += 10;
  writeText("For information only. Please verify findings against the original records with your clinician.", 9, false, "#536579");
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor("#536579");
    doc.text(`Health brief   |   ${formatDate(today)}   |   ${page} / ${pages}`, margin + width, bottom + 18, { align: "right" });
  }
  return { document: doc, filename };
}
