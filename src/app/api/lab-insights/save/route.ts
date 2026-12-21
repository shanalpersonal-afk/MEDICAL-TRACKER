import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { getUserFromRequest } from "@/lib/supabase/auth-cache";
import { canWriteMember, getMemberAccessRole } from "@/lib/auth/member-access";
import { buildBiomarkerReadings, buildReviewedLabRecord, reviewedLabReportSchema } from "@/lib/lab/review";

import { uploadedMedicalFileSchema, verifyMedicalFileReceipt } from "@/app/api/uploadthing/medical-file";

const saveLabReportSchema = z.object({
  memberId: z.string().min(1),
  healthRecordId: z.string().min(1),
  report: reviewedLabReportSchema,
  attachment: uploadedMedicalFileSchema.optional(),
});

export async function POST(request: NextRequest) {
  try {
    const authUser = await getUserFromRequest(request);
    if (!authUser) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const parsed = saveLabReportSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: "Check the reviewed report date and biomarker values." }, { status: 400 });
    }

    const { memberId, healthRecordId, report, attachment } = parsed.data;
    const recordFields = buildReviewedLabRecord(report);
    const readings = buildBiomarkerReadings(report, memberId, healthRecordId);

    // Save the report and readings together, checking write access on the server.
    const result = await prisma.$transaction(async (tx) => {
      const role = await getMemberAccessRole(authUser.userId, authUser.email, memberId, tx);
      if (!canWriteMember(role)) return { status: 403, error: "Forbidden" };

      const fileFields = attachment ? verifyMedicalFileReceipt(attachment, {
        userId: authUser.userId, memberId, recordId: healthRecordId,
      }) : undefined;
      if (attachment && !fileFields) return { status: 400, error: "Invalid original file receipt." };

      const existing = await tx.healthRecord.findUnique({
        where: { id: healthRecordId },
        select: { member_id: true, type: true, is_deleted: true, fileKey: true },
      });
      if (existing && (existing.member_id !== memberId || existing.type !== "lab_report" || existing.is_deleted)) {
        return { status: 409, error: "This health record cannot be used for the lab report." };
      }

      if (existing?.fileKey && fileFields && existing.fileKey !== fileFields.fileKey) {
        return { status: 409, error: "This report already has an original file." };
      }

      // The browser may still be syncing the record. Create it with the same ID
      // if needed, and preserve any existing attachment URLs during updates.
      await tx.healthRecord.upsert({
        where: { id: healthRecordId, member_id: memberId, type: "lab_report", is_deleted: false },
        create: { id: healthRecordId, member_id: memberId, ...recordFields, ...fileFields },
        update: { ...recordFields, ...fileFields },
      });

      // Updating the parent row serializes saves for this report. Retrying a
      // request replaces its readings instead of creating duplicate rows.
      const previous = await tx.biomarkerReading.deleteMany({ where: { memberId, healthRecordId } });
      const saved = await tx.biomarkerReading.createMany({ data: readings });
      return { status: 200, count: saved.count, previouslySaved: previous.count > 0 };
    }, { isolationLevel: "Serializable" });

    if (result.status !== 200) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    return NextResponse.json({ healthRecordId, count: result.count, previouslySaved: result.previouslySaved });
  } catch (error) {
    console.error("Lab biomarker save failed:", error instanceof Error ? error.message : String(error));
    return NextResponse.json({ error: "Couldn't save biomarkers. Please try again." }, { status: 500 });
  }
}
