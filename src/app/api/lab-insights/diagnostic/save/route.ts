import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db/prisma";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { canWriteMember, getMemberAccessRole } from "@/lib/auth/member-access";
import { uploadedMedicalFileSchema, verifyMedicalFileReceipt } from "@/app/api/uploadthing/medical-file";
import { diagnosticReportSchema } from "../diagnostic-report";
import { buildStructuredDiagnosticFields } from "../structured-record";
import { duplicateModeSchema } from "@/lib/lab/overlap";
import { deleteUnreferencedReportFiles, upsertDiagnosticReportForDate } from "@/lib/lab/same-day-reports";

const saveDiagnosticReportSchema = z.object({
  memberId: z.string().min(1),
  healthRecordId: z.string().uuid(),
  report: diagnosticReportSchema,
  attachment: uploadedMedicalFileSchema,
  mode: duplicateModeSchema,
});

export async function POST(request: NextRequest) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const parsed = saveDiagnosticReportSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Check the report details and date." }, { status: 400 });
    const { memberId, healthRecordId, report, attachment, mode } = parsed.data;
    const result = await prisma.$transaction(async (tx) => {
      if (!canWriteMember(await getMemberAccessRole(user.id, user.email, memberId, tx))) {
        return { status: 403 as const, error: "Forbidden" };
      }
      const fileFields = verifyMedicalFileReceipt(attachment, { userId: user.id, memberId, recordId: healthRecordId });
      if (!fileFields) return { status: 400 as const, error: "Invalid original file receipt." };

      const existing = await tx.healthRecord.findUnique({ where: { id: healthRecordId } });
      if (existing && (existing.member_id !== memberId || existing.is_deleted ||
          !existing.tags.includes("diagnostic_report") || existing.title !== report.reportType ||
          existing.visit_date?.slice(0, 10) !== report.reportDate || existing.fileKey !== fileFields.fileKey)) {
        return { status: 409 as const, error: "This record ID is already in use." };
      }

      const saved = await upsertDiagnosticReportForDate(tx, memberId, healthRecordId, report, fileFields, mode);
      if (saved.action !== "skipped") {
        await tx.healthRecord.update({ where: { id: saved.id }, data: {
          ...buildStructuredDiagnosticFields(report),
          ...(saved.action === "updated" && saved.replacedFileKey ? { extractionMeta: Prisma.DbNull } : {}),
        } });
      }
      return { status: 200 as const, saved };
    }, { isolationLevel: "Serializable" });
    if (result.status !== 200) return NextResponse.json({ error: result.error }, { status: result.status });
    const { saved } = result;
    await deleteUnreferencedReportFiles([saved.replacedFileKey]);
    return NextResponse.json({
      healthRecordId: saved.id,
      addedCount: Number(saved.action === "added"),
      updatedCount: Number(saved.action === "updated"),
      skippedCount: Number(saved.action === "skipped"),
    }, { status: saved.action === "added" ? 201 : 200 });
  } catch (error) {
    console.error("Diagnostic report save failed", error instanceof Error ? error.message : String(error));
    return NextResponse.json({ error: "Couldn't save the diagnostic report. Please retry." }, { status: 500 });
  }
}
