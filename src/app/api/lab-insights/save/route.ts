import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { getUserFromRequest } from "@/lib/supabase/auth-cache";
import { canWriteMember, getMemberAccessRole } from "@/lib/auth/member-access";
import { buildBiomarkerReadings, buildReviewedLabRecord, reviewedLabReportSchema } from "@/lib/lab/review";
import { uploadedMedicalFileSchema, verifyMedicalFileReceipt } from "@/app/api/uploadthing/medical-file";
import { diagnosticReportSchema } from "../diagnostic/diagnostic-report";

const saveCombinedReportSchema = z.object({
  memberId: z.string().min(1),
  healthRecordId: z.string().min(1),
  report: reviewedLabReportSchema.optional(),
  diagnosticSections: z.array(z.object({
    healthRecordId: z.string().uuid(),
    report: diagnosticReportSchema,
  })).default([]),
  attachment: uploadedMedicalFileSchema.optional(),
}).refine(({ report, diagnosticSections, healthRecordId, attachment }) => {
  const ids = [...(report ? [healthRecordId] : []), ...diagnosticSections.map((section) => section.healthRecordId)];
  return (!report || report.markers.length > 0) && ids.length > 0 && ids[0] === healthRecordId && new Set(ids).size === ids.length
    && (!diagnosticSections.length || !!attachment);
});

export async function POST(request: NextRequest) {
  try {
    const authUser = await getUserFromRequest(request);
    if (!authUser) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const parsed = saveCombinedReportSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: "Check the reviewed dates, biomarker values and diagnostic findings." }, { status: 400 });
    }

    const { memberId, healthRecordId, report, diagnosticSections, attachment } = parsed.data;
    const result = await prisma.$transaction(async (tx) => {
      if (!canWriteMember(await getMemberAccessRole(authUser.userId, authUser.email, memberId, tx))) {
        return { status: 403, error: "Forbidden" };
      }

      // Verify the single upload receipt against the first record in the batch.
      const fileFields = attachment ? verifyMedicalFileReceipt(attachment, {
        userId: authUser.userId, memberId, recordId: healthRecordId,
      }) : undefined;
      if (attachment && !fileFields) return { status: 400, error: "Invalid original file receipt." };

      const recordIds = [...(report ? [healthRecordId] : []), ...diagnosticSections.map((section) => section.healthRecordId)];
      const existingRecords = await tx.healthRecord.findMany({ where: { id: { in: recordIds } } });
      for (const existing of existingRecords) {
        const isLab = !!report && existing.id === healthRecordId;
        if (existing.member_id !== memberId || existing.is_deleted ||
          (isLab ? existing.type !== "lab_report" : !existing.tags.includes("diagnostic_report")) ||
          (existing.fileKey && fileFields && existing.fileKey !== fileFields.fileKey) ||
          (!isLab && existing.fileKey !== fileFields?.fileKey)) {
          return { status: 409, error: "A record ID is already in use or has been deleted." };
        }
      }

      // Save all confirmed sections and biomarker readings in one transaction.
      // Every record receives the same verified original-file metadata.
      let count = 0;
      let previouslySaved = false;
      let labRecord = null;
      if (report) {
        const fields = { ...buildReviewedLabRecord(report), ...fileFields };
        labRecord = await tx.healthRecord.upsert({
          where: { id: healthRecordId, member_id: memberId, type: "lab_report", is_deleted: false },
          create: { id: healthRecordId, member_id: memberId, ...fields },
          update: fields,
        });
        const previous = await tx.biomarkerReading.deleteMany({ where: { memberId, healthRecordId } });
        const saved = await tx.biomarkerReading.createMany({ data: buildBiomarkerReadings(report, memberId, healthRecordId) });
        count = saved.count;
        previouslySaved = previous.count > 0;
      }

      for (const section of diagnosticSections) {
        const details = section.report;
        const fields = {
          title: details.reportType,
          visit_date: details.reportDate,
          hospital_name: details.facilityName || null,
          diagnosis: details.impression || null,
          notes: JSON.stringify({ _type: "diagnostic_report_v1", ...details }),
          tags: ["diagnostic_report", details.reportType],
          ...fileFields,
        };
        await tx.healthRecord.upsert({
          where: { id: section.healthRecordId, member_id: memberId, is_deleted: false },
          create: { id: section.healthRecordId, member_id: memberId, type: "other", ...fields },
          update: fields,
        });
      }
      return { status: 200, count, previouslySaved, recordIds, labRecord };
    }, { isolationLevel: "Serializable" });

    if (result.status !== 200) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    return NextResponse.json({ healthRecordId, count: result.count, previouslySaved: result.previouslySaved, recordIds: result.recordIds, labRecord: result.labRecord });
  } catch (error) {
    console.error("Combined report save failed:", error instanceof Error ? error.message : String(error));
    return NextResponse.json({ error: "Couldn't save the report. Please try again." }, { status: 500 });
  }
}
