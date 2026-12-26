import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { extractionMetaSchema } from "../extraction-meta";
import { linkUploadedReportTests } from "@/app/api/members/[id]/records/advised-test-links";
import { prisma } from "@/lib/db/prisma";
import { getUserFromRequest } from "@/lib/supabase/auth-cache";
import { canWriteMember, getMemberAccessRole } from "@/lib/auth/member-access";
import { buildReviewedLabRecord, reviewedLabReportSchema } from "@/lib/lab/review";
import { uploadedMedicalFileSchema, verifyMedicalFileReceipt } from "@/app/api/uploadthing/medical-file";
import { diagnosticReportSchema, mergeDiagnosticMeasurements } from "../diagnostic/diagnostic-report";
import { buildStructuredDiagnosticFields } from "../diagnostic/structured-record";
import { getBiomarkerClinicalPanel } from "@/lib/lab/trends";
import { duplicateModeSchema, type ReportSaveSummary } from "@/lib/lab/overlap";
import {
  deleteUnreferencedReportFiles, findSameDayDuplicates, uniqueReviewedBiomarkers,
  upsertBiomarkerReadingsForDate, upsertDiagnosticReportForDate,
} from "@/lib/lab/same-day-reports";

const saveCombinedReportSchema = z.object({
  memberId: z.string().min(1),
  advisedTests: z.array(z.object({
    sourceRecordId: z.string().min(1),
    test: z.string().trim().min(1),
  })).default([]),
  healthRecordId: z.string().min(1),
  report: reviewedLabReportSchema.optional(),
  diagnosticSections: z.array(z.object({
    healthRecordId: z.string().uuid(),
    report: diagnosticReportSchema,
  })).default([]),
  attachment: uploadedMedicalFileSchema.optional(),
  mode: duplicateModeSchema,
  extractionMeta: extractionMetaSchema.optional(),
}).refine(({ report, diagnosticSections, healthRecordId, attachment, extractionMeta }) => {
  const ids = [...(report ? [healthRecordId] : []), ...diagnosticSections.map((section) => section.healthRecordId)];
  return (!report || report.markers.length > 0) && (ids.length ? ids[0] === healthRecordId && new Set(ids).size === ids.length : !!attachment && !!extractionMeta)
    && (!(diagnosticSections.length || extractionMeta) || !!attachment);
});

export async function POST(request: NextRequest) {
  try {
    const authUser = await getUserFromRequest(request);
    if (!authUser) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const parsed = saveCombinedReportSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: "Check the reviewed dates, biomarker values and diagnostic findings." }, { status: 400 });
    }

    const { memberId, healthRecordId, report, diagnosticSections, attachment, mode, extractionMeta, advisedTests } = parsed.data;
    const result = await prisma.$transaction(async (tx) => {
      if (!canWriteMember(await getMemberAccessRole(authUser.userId, authUser.email, memberId, tx))) {
        return { status: 403 as const, error: "Forbidden" };
      }

      // Verify the single upload receipt against the first record in the batch.
      const fileFields = attachment ? verifyMedicalFileReceipt(attachment, {
        userId: authUser.userId, memberId, recordId: healthRecordId,
      }) : undefined;
      if (attachment && !fileFields) return { status: 400 as const, error: "Invalid original file receipt." };

      const recordIds = [...(report ? [healthRecordId] : []), ...diagnosticSections.map((section) => section.healthRecordId)];
      if (!recordIds.length) recordIds.push(healthRecordId);
      const existingRecords = await tx.healthRecord.findMany({ where: { id: { in: recordIds } } });
      const attachmentOnlyRecord = existingRecords.find((existing) => existing.id === healthRecordId && existing.tags.includes("medical_report_attachment"));
      for (const existing of existingRecords) {
        if (existing === attachmentOnlyRecord) {
          if (extractionMeta && fileFields && existing.member_id === memberId && !existing.is_deleted && existing.fileKey === fileFields.fileKey) continue;
          return { status: 409 as const, error: "A record ID is already in use or has been deleted." };
        }
        const isLab = !!report && existing.id === healthRecordId;
        const expectedDate = isLab ? report.reportDate : diagnosticSections.find((section) => section.healthRecordId === existing.id)?.report.reportDate;
        const expectedType = diagnosticSections.find((section) => section.healthRecordId === existing.id)?.report.reportType;
        if (existing.member_id !== memberId || existing.is_deleted ||
          (isLab ? existing.type !== "lab_report" : !existing.tags.includes("diagnostic_report") ||
            existing.title !== expectedType) ||
          existing.visit_date?.slice(0, 10) !== expectedDate ||
          (existing.fileKey && fileFields && existing.fileKey !== fileFields.fileKey) ||
          (!isLab && existing.fileKey !== fileFields?.fileKey)) {
          return { status: 409 as const, error: "A record ID is already in use or has been deleted." };
        }
      }

      // Match current database readings inside the save transaction, even if the preview is stale.
      const summary: ReportSaveSummary = { addedCount: 0, updatedCount: 0, skippedCount: 0 };
      const savedRecordIds: string[] = [];
      const replacedFileKeys: (string | null | undefined)[] = [];
      let count = 0;
      let previouslySaved = false;
      let addedCanonicalNames: string[] = [];
      let labRecord = null;
      let originalAttached = false;
      // A stable attachment-only record also makes repeated save requests safe.
      if (attachmentOnlyRecord) {
        const linkedCount = await linkUploadedReportTests(tx, memberId, [attachmentOnlyRecord.id], advisedTests, fileFields?.fileKey);
        return { status: 200 as const, count, previouslySaved, recordIds: [attachmentOnlyRecord.id], labRecord, summary: { ...summary, skippedCount: (report?.markers.length ?? 0) + diagnosticSections.length }, addedCanonicalNames, replacedFileKeys, linkedCount };
      }
      if (report) {
        const markers = uniqueReviewedBiomarkers(report);
        const { biomarkers } = await findSameDayDuplicates(tx, {
          memberId, reportDate: report.reportDate,
          canonicalNames: markers.map((marker) => marker.canonicalName),
          diagnosticReportTypes: [],
        });
        const markersToSave = markers.filter((marker) => mode === "update" ||
          !biomarkers.has(marker.canonicalName.toLowerCase()));
        previouslySaved = biomarkers.size > 0;

        // Keep prior source reports for their original files and any readings not in this upload.
        // A fully skipped lab section does not create an empty lab record.
        if (markersToSave.length) {
          // Labs store a summary of the readings saved for this report in structuredData.
          const facilityName = report.labName || null;
          const structuredData = {
            labName: facilityName,
            reportDate: report.reportDate,
            markerCount: markersToSave.length,
            flaggedCount: markersToSave.filter(({ status }) => status === "high" || status === "low" || status === "critical").length,
            panelNames: [...new Set(markersToSave.map((marker) => getBiomarkerClinicalPanel(marker.canonicalName)))],
          };
          const fields = {
            ...buildReviewedLabRecord({ ...report, markers }),
            facilityName, structuredData, ...fileFields,
            ...(extractionMeta ? { extractionMeta } : {}),
          };
          labRecord = await tx.healthRecord.upsert({
            where: { id: healthRecordId, member_id: memberId, type: "lab_report", is_deleted: false },
            create: { id: healthRecordId, member_id: memberId, ...fields },
            update: fields,
          });
          savedRecordIds.push(labRecord.id);
          originalAttached = !!fileFields;
        } else {
          labRecord = existingRecords.find((record) => record.id === healthRecordId) ?? null;
          if (labRecord) {
            savedRecordIds.push(labRecord.id);
            originalAttached = !!fileFields && labRecord.fileKey === fileFields.fileKey;
          }
        }
        const saved = await upsertBiomarkerReadingsForDate(tx, report, memberId, healthRecordId, mode, biomarkers);
        summary.addedCount += saved.addedCount;
        summary.updatedCount += saved.updatedCount;
        summary.skippedCount += saved.skippedCount;
        count = saved.addedCount + saved.updatedCount;
        addedCanonicalNames = saved.addedCanonicalNames;
      }

      // Preserve findings from multiple sections of the same type and date within one upload.
      const diagnosticsByDateAndType = new Map<string, (typeof diagnosticSections)[number]>();
      for (const section of diagnosticSections) {
        const key = section.report.reportDate + ":" + section.report.reportType;
        const previous = diagnosticsByDateAndType.get(key);
        if (previous) {
          previous.report = {
            ...previous.report,
            facilityName: previous.report.facilityName || section.report.facilityName,
            specialty: previous.report.specialty && previous.report.specialty !== "Other"
              ? previous.report.specialty : section.report.specialty ?? previous.report.specialty,
            measurements: mergeDiagnosticMeasurements(previous.report.measurements, section.report.measurements),
            keyFindings: [...new Set([...previous.report.keyFindings, ...section.report.keyFindings])],
            impression: [...new Set([previous.report.impression, section.report.impression].filter(Boolean))].join("\n"),
          };
        } else {
          diagnosticsByDateAndType.set(key, { ...section });
        }
      }
      for (const section of diagnosticsByDateAndType.values()) {
        const saved = await upsertDiagnosticReportForDate(tx, memberId, section.healthRecordId, section.report, fileFields ?? undefined, mode);
        savedRecordIds.push(saved.id);
        replacedFileKeys.push(saved.replacedFileKey);
        // Audit metadata follows the newly stored original. Skipped duplicates retain their own audit.
        if (saved.action !== "skipped") {
          originalAttached = originalAttached || !!fileFields;
          await tx.healthRecord.update({ where: { id: saved.id }, data: {
            ...buildStructuredDiagnosticFields(section.report),
            ...(extractionMeta || saved.replacedFileKey ? { extractionMeta: extractionMeta ?? Prisma.DbNull } : {}),
          } });
        } else if (fileFields) {
          const existing = await tx.healthRecord.findUnique({ where: { id: saved.id }, select: { fileKey: true } });
          originalAttached = originalAttached || existing?.fileKey === fileFields.fileKey;
        }
        if (saved.action === "added") summary.addedCount++;
        else if (saved.action === "updated") summary.updatedCount++;
        else summary.skippedCount++;
      }
      // Keep the original even when every page failed or all partial findings were skipped.
      if (fileFields && extractionMeta && !originalAttached && (!report && !diagnosticSections.length || extractionMeta.status === "partial")) {
        const original = await tx.healthRecord.create({
          data: {
            id: healthRecordId,
            member_id: memberId,
            type: "other",
            title: fileFields.fileName || "Medical report attachment",
            tags: ["medical_report_attachment"],
            ...fileFields,
            extractionMeta,
          },
        });
        savedRecordIds.unshift(original.id);
      }
      const linkedCount = await linkUploadedReportTests(tx, memberId, savedRecordIds, advisedTests, fileFields?.fileKey);
      return { status: 200 as const, count, previouslySaved, recordIds: savedRecordIds, labRecord, summary, addedCanonicalNames, replacedFileKeys, linkedCount };
    }, { isolationLevel: "Serializable", timeout: 30_000 });

    if (result.status !== 200) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    await deleteUnreferencedReportFiles(result.replacedFileKeys);
    return NextResponse.json({
      healthRecordId: result.recordIds[0] ?? healthRecordId,
      count: result.count, previouslySaved: result.previouslySaved, recordIds: result.recordIds, labRecord: result.labRecord,
      ...result.summary, addedCanonicalNames: result.addedCanonicalNames, linkedCount: result.linkedCount,
    });
  } catch (error) {
    console.error("Combined report save failed:", error instanceof Error ? error.message : String(error));
    return NextResponse.json({ error: "Couldn't save the report. Please try again." }, { status: 500 });
  }
}
