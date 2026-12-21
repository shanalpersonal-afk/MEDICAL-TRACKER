import { NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { memberAccessWhere, normalizeEmail, resolveMemberAccessRole } from "@/lib/auth/member-access";
import { getBiomarkerReadingStatus } from "@/lib/lab/trends";
import { normalizeVitalReading, SUGAR_TYPES, VITAL_CONFIG, type VitalReading } from "../[id]/vitals/vitals-model";

export type CareCircleMember = {
  id: string;
  name: string;
  relation: string;
  avatarUrl: string | null;
  isSelf: boolean;
  isClaimedSelf: boolean;
  accessRole: "OWNER" | "EDITOR" | "VIEWER";
  isClaimable: boolean;
  flaggedCount: number;
  biomarkerCount: number;
  unknownCount: number;
  activeMedicineCount: number;
  latestVital: { label: string; value: string; date: string } | null;
  lastReportDate: string | null;
  partialReportCount: number;
};

function formatLatestVital(reading: VitalReading): CareCircleMember["latestVital"] {
  return {
    label: reading.type === "bp" ? "BP" : reading.type === "sugar" ? "Sugar" : `${VITAL_CONFIG[reading.type].label} sugar`,
    value: reading.type === "bp" ? `${reading.value.systolic}/${reading.value.diastolic} ${reading.unit}` : `${reading.value} ${reading.unit}`,
    date: reading.recordedAt,
  };
}

export async function GET() {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    // Resolve ownership and Gmail grants before reading any health data.
    const members = await prisma.$transaction(async (tx) => {
      const accessibleMembers = await tx.member.findMany({
        where: memberAccessWhere(user.id, user.email),
        select: {
          id: true, name: true, relation: true, avatar_url: true, user_id: true, selfUserId: true,
          member_access: {
            where: { sharedWithEmail: normalizeEmail(user.email) },
            select: { role: true, isClaimable: true },
          },
        },
        orderBy: { created_at: "asc" },
      });
      const scopedMembers = accessibleMembers.flatMap((member) => {
        const accessRole = resolveMemberAccessRole(user.id, member);
        return accessRole ? [{ ...member, accessRole }] : [];
      });
      const memberIds = scopedMembers.map((member) => member.id);
      const hasClaimedProfile = scopedMembers.some((member) => member.selfUserId === user.id);
      const records = await tx.healthRecord.findMany({
        where: { member_id: { in: memberIds }, is_deleted: false },
        select: { id: true, member_id: true, type: true, tags: true, visit_date: true, extractionMeta: true },
      });
      const activeRecordIds = new Set(records.map((record) => record.id));
      const readings = await tx.biomarkerReading.findMany({
        where: { memberId: { in: memberIds } },
        orderBy: [{ reportDate: "desc" }, { createdAt: "desc" }, { id: "desc" }],
      });
      const medicineCounts = await tx.medicine.groupBy({
        by: ["member_id"],
        where: { member_id: { in: memberIds }, is_deleted: false, is_active: true, courseType: "long_term" },
        _count: { _all: true },
      });
      const metrics = await tx.healthMetric.findMany({
        where: { member_id: { in: memberIds }, is_deleted: false, type: { in: ["bp", "sugar", ...SUGAR_TYPES] } },
        orderBy: [{ created_at: "desc" }, { id: "desc" }],
      });

      // Count each biomarker once, using its latest active reading.
      return scopedMembers.map((member): CareCircleMember => {
        const { accessRole } = member;
        const latestReadings = new Map<string, typeof readings[number]>();
        for (const reading of readings) {
          if (reading.memberId !== member.id || (reading.healthRecordId && !activeRecordIds.has(reading.healthRecordId))) continue;
          const key = reading.canonicalName.trim().toLowerCase();
          if (!latestReadings.has(key)) latestReadings.set(key, reading);
        }
        const statuses = [...latestReadings.values()].map((reading) => getBiomarkerReadingStatus({
          ...reading,
          reportDate: reading.reportDate.toISOString(),
          createdAt: reading.createdAt.toISOString(),
        }));
        const memberRecords = records.filter((record) => record.member_id === member.id);
        const partialRecords = memberRecords.filter(({ extractionMeta }) => extractionMeta && typeof extractionMeta === "object" && !Array.isArray(extractionMeta) && extractionMeta.status === "partial");
        const lastReportDate = memberRecords
          .filter((record) => record.type === "lab_report" || record.tags.includes("diagnostic_report") || record.extractionMeta)
          .map((record) => record.visit_date)
          .filter((date): date is string => !!date)
          .sort((a, b) => b.localeCompare(a))[0] ?? null;
        const latestVital = metrics.filter((metric) => metric.member_id === member.id)
          .map(normalizeVitalReading)
          .filter((reading): reading is VitalReading => reading !== null)
          .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt))[0];
        const isClaimedSelf = member.selfUserId === user.id;
        return {
          id: member.id,
          name: member.name,
          relation: member.relation,
          avatarUrl: member.avatar_url,
          accessRole,
          isSelf: isClaimedSelf || (accessRole === "OWNER" && member.relation === "self"),
          isClaimedSelf,
          isClaimable: !hasClaimedProfile && accessRole !== "OWNER" && member.selfUserId === null && member.member_access[0]?.isClaimable === true,
          biomarkerCount: statuses.length,
          flaggedCount: statuses.filter((status) => status === "high" || status === "low" || status === "critical").length,
          unknownCount: statuses.filter((status) => status === "unknown").length,
          activeMedicineCount: medicineCounts.find((count) => count.member_id === member.id)?._count._all ?? 0,
          latestVital: latestVital ? formatLatestVital(latestVital) : null,
          lastReportDate,
          partialReportCount: partialRecords.length,
        };
      });
    }, { isolationLevel: "RepeatableRead" });

    return NextResponse.json({ userId: user.id, members }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("GET /api/members/summary failed", error);
    return NextResponse.json({ error: "Couldn't load Care Circle." }, { status: 500 });
  }
}
