import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { canWriteMember, getMemberAccessRole } from "@/lib/auth/member-access";
import { uploadedMedicalFileSchema, verifyMedicalFileReceipt } from "@/app/api/uploadthing/medical-file";
import { diagnosticReportSchema } from "../diagnostic-report";

const saveDiagnosticReportSchema = z.object({
  memberId: z.string().min(1),
  healthRecordId: z.string().uuid(),
  report: diagnosticReportSchema,
  attachment: uploadedMedicalFileSchema,
});

export async function POST(request: NextRequest) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const parsed = saveDiagnosticReportSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Check the report details and date." }, { status: 400 });
    const { memberId, healthRecordId, report, attachment } = parsed.data;
    return await prisma.$transaction(async (tx) => {
      if (!canWriteMember(await getMemberAccessRole(user.id, user.email, memberId, tx))) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      const fileFields = verifyMedicalFileReceipt(attachment, { userId: user.id, memberId, recordId: healthRecordId });
      if (!fileFields) return NextResponse.json({ error: "Invalid original file receipt." }, { status: 400 });

      const existing = await tx.healthRecord.findUnique({ where: { id: healthRecordId } });
      if (existing && (existing.member_id !== memberId || existing.is_deleted ||
          !existing.tags.includes("diagnostic_report") || existing.fileKey !== fileFields.fileKey)) {
        return NextResponse.json({ error: "This record ID is already in use." }, { status: 409 });
      }

      // Store diagnostics using the compatible Other record type and dedicated report metadata.
      const fields = {
        title: report.reportType,
        visit_date: report.reportDate,
        hospital_name: report.facilityName || null,
        diagnosis: report.impression || null,
        notes: JSON.stringify({ _type: "diagnostic_report_v1", ...report }),
        tags: ["diagnostic_report", report.reportType],
        ...fileFields,
      };
      await tx.healthRecord.upsert({
        where: { id: healthRecordId, member_id: memberId, is_deleted: false },
        create: { id: healthRecordId, member_id: memberId, type: "other", ...fields },
        update: fields,
      });
      return NextResponse.json({ healthRecordId }, { status: 201 });
    }, { isolationLevel: "Serializable" });
  } catch (error) {
    console.error("Diagnostic report save failed", error instanceof Error ? error.message : String(error));
    return NextResponse.json({ error: "Couldn't save the diagnostic report. Please retry." }, { status: 500 });
  }
}
