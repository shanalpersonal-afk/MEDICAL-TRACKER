import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { deleteMedicalFiles } from "@/app/api/uploadthing/medical-file";
import type { DiagnosticReport } from "@/app/api/lab-insights/diagnostic/diagnostic-report";
import { normalizeBiomarkerName } from "./normalize";
import { buildBiomarkerReadings, type ReviewedLabReport } from "./review";
import type { DuplicateMode, SameDayCheck } from "./overlap";

// Report dates are stored as UTC calendar dates, independent of the server's timezone.
function getReportDayRange(reportDate: string) {
  const start = new Date(`${reportDate}T00:00:00.000Z`);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 1);
  return { gte: start, lt: end };
}

export async function findSameDayDuplicates(database: Prisma.TransactionClient, check: SameDayCheck) {
  const names = [...new Set(check.canonicalNames.map(normalizeBiomarkerName))];
  const readings = names.length ? await database.biomarkerReading.findMany({
    where: {
      memberId: check.memberId,
      reportDate: getReportDayRange(check.reportDate),
      canonicalName: { in: names, mode: "insensitive" },
      OR: [{ healthRecordId: null }, { healthRecord: { is_deleted: false } }],
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  }) : [];

  const biomarkers = new Map<string, (typeof readings)[number]>();
  for (const reading of readings) {
    const key = reading.canonicalName.toLowerCase();
    if (!biomarkers.has(key)) biomarkers.set(key, reading);
  }

  // Diagnostic visit dates are strings, including legacy ISO date-time strings.
  const records = check.diagnosticReportTypes.length ? await database.healthRecord.findMany({
    where: {
      member_id: check.memberId,
      is_deleted: false,
      tags: { has: "diagnostic_report" },
      OR: [
        { visit_date: check.reportDate },
        { visit_date: { startsWith: `${check.reportDate}T` } },
        { visit_date: { startsWith: `${check.reportDate} ` } },
      ],
    },
    orderBy: [{ updated_at: "desc" }, { id: "desc" }],
  }) : [];
  const diagnostics = new Map<string, (typeof records)[number]>();
  for (const type of check.diagnosticReportTypes) {
    const key = type.toLowerCase();
    const match = records.find((record) => record.title.toLowerCase() === key ||
      record.tags.some((tag) => tag.toLowerCase() === key));
    if (match) diagnostics.set(key, match);
  }
  return { biomarkers, diagnostics };
}

// Keep the final occurrence of each reviewed marker within a single upload.
export function uniqueReviewedBiomarkers(report: ReviewedLabReport) {
  return [...new Map(report.markers.map((marker) => [
    normalizeBiomarkerName(marker.canonicalName).toLowerCase(), marker,
  ])).values()];
}

export async function upsertBiomarkerReadingsForDate(
  tx: Prisma.TransactionClient,
  report: ReviewedLabReport,
  memberId: string,
  healthRecordId: string,
  mode: DuplicateMode,
  existing: Awaited<ReturnType<typeof findSameDayDuplicates>>["biomarkers"],
) {
  const summary = { addedCount: 0, updatedCount: 0, skippedCount: 0, addedCanonicalNames: [] as string[] };
  const readings = buildBiomarkerReadings({ ...report, markers: uniqueReviewedBiomarkers(report) }, memberId, healthRecordId);
  const newReadings = readings.filter((reading) => !existing.has(reading.canonicalName.toLowerCase()));
  if (newReadings.length) {
    const saved = await tx.biomarkerReading.createMany({ data: newReadings });
    summary.addedCount = saved.count;
    summary.addedCanonicalNames = newReadings.map((reading) => reading.canonicalName);
  }
  for (const reading of readings) {
    const match = existing.get(reading.canonicalName.toLowerCase());
    if (!match) continue;
    if (mode === "update") {
      await tx.biomarkerReading.update({ where: { id: match.id }, data: reading });
      summary.updatedCount++;
    } else {
      summary.skippedCount++;
    }
  }
  return summary;
}

type MedicalFileFields = Pick<Prisma.HealthRecordUncheckedCreateInput, "fileUrl" | "fileKey" | "fileName" | "fileMimeType">;

// Update the matched diagnostic record in place and retain its stable ID.
export async function upsertDiagnosticReportForDate(
  tx: Prisma.TransactionClient,
  memberId: string,
  healthRecordId: string,
  report: DiagnosticReport,
  fileFields: MedicalFileFields | undefined,
  mode: DuplicateMode,
) {
  const { diagnostics } = await findSameDayDuplicates(tx, {
    memberId, reportDate: report.reportDate, canonicalNames: [], diagnosticReportTypes: [report.reportType],
  });
  const existing = diagnostics.get(report.reportType.toLowerCase());
  if (existing && mode === "skip") {
    return { id: existing.id, action: "skipped" as const, replacedFileKey: null };
  }
  const fields = {
    title: report.reportType,
    visit_date: report.reportDate,
    hospital_name: report.facilityName || null,
    diagnosis: report.impression || null,
    notes: JSON.stringify({ _type: "diagnostic_report_v1", ...report }),
    tags: ["diagnostic_report", report.reportType],
    ...fileFields,
  };
  if (existing) {
    await tx.healthRecord.update({ where: { id: existing.id }, data: fields });
    return {
      id: existing.id, action: "updated" as const,
      replacedFileKey: fileFields && existing.fileKey !== fileFields.fileKey ? existing.fileKey : null,
    };
  }
  await tx.healthRecord.create({ data: { id: healthRecordId, member_id: memberId, type: "other", ...fields } });
  return { id: healthRecordId, action: "added" as const, replacedFileKey: null };
}

// Only clean up files after the save commits, and check references across all members.
export async function deleteUnreferencedReportFiles(fileKeys: (string | null | undefined)[]) {
  for (const fileKey of new Set(fileKeys.filter((key): key is string => Boolean(key)))) {
    try {
      await prisma.$transaction(async (tx) => {
        if (await tx.healthRecord.count({ where: { fileKey } }) === 0) {
          await deleteMedicalFiles([fileKey]);
        }
      }, { isolationLevel: "Serializable" });
    } catch (error) {
      console.error("Couldn't clean up unreferenced report file:", error);
    }
  }
}
