import { Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { canWriteMember, getMemberAccessRole } from "@/lib/auth/member-access";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { prisma } from "@/lib/db/prisma";
import { readClinicalList, readStructuredData, readTestChecklist, recordDate, scanTypes, timelineCategory, visitTypes } from "./timeline";

const pageSchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  offset: z.coerce.number().int().min(0).max(2147483647).default(0),
  search: z.string().trim().max(200).default(""),
  type: z.enum(["All", "Visits & Rx", "Labs", "Scans"]).default("All"),
  specialty: z.string().optional(),
  diagnosis: z.string().optional(),
  pendingTests: z.literal("1").optional(),
  recordId: z.string().min(1).optional(),
});

const medicineFields = {
  id: true, name: true, dosage: true, frequency: true, courseType: true, is_active: true,
} satisfies Prisma.MedicineSelect;

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const parsed = pageSchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!parsed.success) return NextResponse.json({ error: "Invalid record filters." }, { status: 400 });
  const { limit, offset, search, type, specialty, diagnosis } = parsed.data;

  return prisma.$transaction(async (tx) => {
    const role = await getMemberAccessRole(user.id, user.email, id, tx);
    if (!role) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

    // Review needs the full pending list, including visits beyond the first timeline page.
    if (parsed.data.pendingTests) {
      if (!canWriteMember(role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      const visits = await tx.healthRecord.findMany({
        where: { member_id: id, is_deleted: false, type: { in: visitTypes } },
        select: { id: true, type: true, tags: true, structuredData: true, visit_date: true, created_at: true },
        orderBy: { created_at: "desc" },
      });
      const pendingTests = visits.flatMap((visit) => {
        if (timelineCategory(visit) !== "Visits & Rx") return [];
        const { completedTests } = readTestChecklist(visit.structuredData);
        const visitDate = recordDate({ visit_date: visit.visit_date, created_at: visit.created_at.toISOString() });
        return readClinicalList(readStructuredData(visit.structuredData).testsAdvised)
          .filter((test) => !completedTests.includes(test))
          .map((test) => ({ sourceRecordId: visit.id, test, visitDate }));
      });
      return NextResponse.json({ pendingTests }, { headers: { "Cache-Control": "private, no-store" } });
    }

    // Sort by the clinical date, falling back to creation for undated records.
    // Page IDs first so only the visible records load notes, files and medicines.
    const scans = Prisma.sql`(r.type IN (${Prisma.join(scanTypes)}) OR 'diagnostic_report' = ANY(r.tags)
      OR r."structuredData"->>'reportType' IS NOT NULL)`;
    const filters = [
      Prisma.sql`r.member_id = ${id}`,
      Prisma.sql`r.is_deleted = false`,
    ];
    if (type === "Labs") filters.push(Prisma.sql`r.type = 'lab_report'`);
    if (parsed.data.recordId) filters.push(Prisma.sql`r.id = ${parsed.data.recordId}`);
    if (type === "Scans") filters.push(Prisma.sql`r.type <> 'lab_report' AND ${scans}`);
    if (type === "Visits & Rx") filters.push(Prisma.sql`r.type IN (${Prisma.join(visitTypes)}) AND NOT COALESCE(${scans}, false)`);
    if (specialty) filters.push(Prisma.sql`trim(r.specialty) = ${specialty}`);
    if (diagnosis) filters.push(Prisma.sql`trim(r.diagnosis) = ${diagnosis}`);
    if (search) {
      const pattern = `%${search.replace(/[\\%_]/g, "\\$&")}%`;
      filters.push(Prisma.sql`(
        concat_ws(' ', r.title, r.diagnosis, r."doctorName", r.doctor_name, r."facilityName",
          r.hospital_name, r.specialty, r.notes, r."structuredData"->>'testsAdvised',
          r."structuredData"->>'impression', r."structuredData"->>'keyFindings') ILIKE ${pattern}
        OR EXISTS (SELECT 1 FROM medicines m WHERE m.member_id = r.member_id AND NOT m.is_deleted
          AND COALESCE(m."healthRecordId", m.record_id) = r.id AND m.name ILIKE ${pattern})
      )`);
    }
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT r.id FROM health_records r
      WHERE ${Prisma.join(filters, " AND ")}
      ORDER BY COALESCE(NULLIF(left(r.visit_date, 10), ''), to_char(r.created_at, 'YYYY-MM-DD')) DESC,
        r.created_at DESC, r.id DESC
      LIMIT ${limit + 1} OFFSET ${offset}
    `;
    const ids = rows.slice(0, limit).map((row) => row.id);
    const records = await tx.healthRecord.findMany({
      where: { id: { in: ids }, member_id: id, is_deleted: false },
      omit: { raw_ocr_text: true, ai_extracted: true },
      include: {
        medicines: { where: { member_id: id, is_deleted: false, healthRecordId: null }, select: medicineFields },
        prescriptionMedicines: { where: { member_id: id, is_deleted: false }, select: medicineFields },
      },
    });
    const byId = new Map(records.map(({ medicines, prescriptionMedicines, ...record }) => [
      record.id,
      {
        ...record,
        medicines: [...prescriptionMedicines, ...medicines].map(({ is_active, ...medicine }) => ({
          ...medicine, isActive: is_active,
        })),
      },
    ]));
    return NextResponse.json({
      records: ids.map((recordId) => byId.get(recordId)),
      nextOffset: rows.length > limit ? offset + limit : null,
    }, { headers: { "Cache-Control": "private, no-store" } });
  }, { isolationLevel: "RepeatableRead" });
}
