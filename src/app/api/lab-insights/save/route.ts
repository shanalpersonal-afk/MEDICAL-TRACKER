import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { getUserFromRequest } from "@/lib/supabase/auth-cache";
import { buildBiomarkerReadings, buildReviewedLabRecord, reviewedLabReportSchema } from "@/lib/lab/review";

const saveLabReportSchema = z.object({
  memberId: z.string().min(1),
  healthRecordId: z.string().min(1),
  report: reviewedLabReportSchema,
});

export async function POST(request: NextRequest) {
  try {
    const authUser = await getUserFromRequest(request);
    if (!authUser) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const parsed = saveLabReportSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: "Check the reviewed report date and biomarker values." }, { status: 400 });
    }

    const { memberId, healthRecordId, report } = parsed.data;
    const recordFields = buildReviewedLabRecord(report);
    const readings = buildBiomarkerReadings(report, memberId, healthRecordId);

    // Save the report and readings together, checking ownership on the server.
    const result = await prisma.$transaction(async (tx) => {
      const member = await tx.member.findFirst({
        where: { id: memberId, user_id: authUser.userId, is_deleted: false },
        select: { id: true },
      });
      if (!member) return { status: 403, error: "You can only save biomarkers for a member you own." };

      const existing = await tx.healthRecord.findUnique({
        where: { id: healthRecordId },
        select: { member_id: true, type: true, is_deleted: true },
      });
      if (existing && (existing.member_id !== memberId || existing.type !== "lab_report" || existing.is_deleted)) {
        return { status: 409, error: "This health record cannot be used for the lab report." };
      }

      // The browser may still be syncing the record. Create it with the same ID
      // if needed, and preserve any existing attachment URLs during updates.
      await tx.healthRecord.upsert({
        where: { id: healthRecordId, member_id: memberId, type: "lab_report", is_deleted: false },
        create: { id: healthRecordId, member_id: memberId, ...recordFields },
        update: recordFields,
      });

      // Updating the parent row serializes saves for this report. Retrying a
      // request replaces its readings instead of creating duplicate rows.
      const previous = await tx.biomarkerReading.deleteMany({ where: { memberId, healthRecordId } });
      const saved = await tx.biomarkerReading.createMany({ data: readings });
      return { status: 200, count: saved.count, previouslySaved: previous.count > 0 };
    });

    if (result.status !== 200) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    return NextResponse.json({ healthRecordId, count: result.count, previouslySaved: result.previouslySaved });
  } catch (error) {
    console.error("Lab biomarker save failed:", error instanceof Error ? error.message : String(error));
    return NextResponse.json({ error: "Couldn't save biomarkers. Please try again." }, { status: 500 });
  }
}
