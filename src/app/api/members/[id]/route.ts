import { z } from "zod";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { canWriteMember, getMemberAccessRole, memberAccessWhere, normalizeEmail, resolveMemberAccessRole } from "@/lib/auth/member-access";
import { memberSchema } from "@/lib/utils/validators";
import { deleteMedicalFiles } from "@/app/api/uploadthing/medical-file";
import { normalizeBaselineEntries } from "../medical-baseline";
import { baselineFields, baselineUpdate } from "./baseline/fields";

const profilePatch = z.object({
  baseline: baselineFields.optional(),
  ...baselineFields.shape,
  chronic_conditions: baselineFields.shape.chronicConditions,
  conditions: baselineFields.shape.chronicConditions,
});

function mergedConditions(profile: { chronicConditions: string[]; chronic_conditions: string[]; conditions?: string[] }) {
  // Keep entries from older profiles even when the newer list already has values.
  return normalizeBaselineEntries([
    ...profile.chronicConditions, ...profile.chronic_conditions, ...(profile.conditions ?? []),
  ]);
}

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const { id } = await params;
    const member = await prisma.member.findFirst({
      where: { id, ...memberAccessWhere(user.id, user.email) },
      include: {
        member_access: { where: { sharedWithEmail: normalizeEmail(user.email) }, select: { role: true } },
        records: { orderBy: [{ visit_date: "desc" }, { created_at: "desc" }] },
        medicines: { where: { is_deleted: false } },
        user: { select: { name: true } },
      },
    });
    if (!member) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    const { member_access, records, medicines, user: owner, ...profile } = member;
    const accessRole = resolveMemberAccessRole(user.id, { ...profile, member_access });
    const chronicConditions = mergedConditions(profile);
    return NextResponse.json({
      member: {
        ...profile, chronicConditions, chronic_conditions: chronicConditions, accessRole,
        isShared: accessRole !== "OWNER", sharedByName: accessRole !== "OWNER" ? owner.name : null,
      },
      records: records.filter((record) => !record.is_deleted),
      deletedRecordIds: accessRole === "OWNER" ? records.filter((record) => record.is_deleted).map((record) => record.id) : [],
      medicines,
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("GET member failed", error);
    return NextResponse.json({ error: "Couldn't load profile." }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const { id } = await params;
    const body = await request.json().catch(() => null);
    const parsed = memberSchema.safeParse(body);
    const lists = profilePatch.safeParse(body);
    return await prisma.$transaction(async (tx) => {
      const role = await getMemberAccessRole(user.id, user.email, id, tx);
      if (!canWriteMember(role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      if (!parsed.success || !lists.success) return NextResponse.json({ error: "Invalid profile details" }, { status: 400 });
      const member = await tx.member.findUniqueOrThrow({
        where: { id },
        select: { selfUserId: true, chronicConditions: true, chronic_conditions: true },
      });
      const { name, relation, date_of_birth, blood_group, gender, emergency_contact_name, emergency_contact_phone, avatar_url } = parsed.data;
      const { baseline, chronicConditions, chronic_conditions, conditions, allergies, pastSurgeries } = lists.data;
      // A partial edit must leave untouched lists alone, even when the form schema supplies defaults.
      const changes = baseline ?? { allergies, pastSurgeries, chronicConditions };
      if (!baseline && (chronic_conditions || conditions)) {
        changes.chronicConditions = mergedConditions({
          chronicConditions: chronicConditions ?? [],
          chronic_conditions: chronic_conditions ?? [],
          conditions,
        });
      }
      const saved = mergedConditions(member);
      if (!changes.chronicConditions && (
        JSON.stringify(saved) !== JSON.stringify(member.chronicConditions) ||
        JSON.stringify(saved) !== JSON.stringify(member.chronic_conditions)
      )) {
        changes.chronicConditions = saved;
      }
      const updated = await tx.member.update({
        where: { id, is_deleted: false },
        select: { chronicConditions: true, allergies: true, pastSurgeries: true },
        data: {
          name, relation: member.selfUserId ? "self" : relation, date_of_birth, blood_group, gender,
          ...baselineUpdate(changes),
          emergency_contact_name, emergency_contact_phone, avatar_url,
        },
      });
      return NextResponse.json({ success: true, baseline: updated });
    }, { isolationLevel: "Serializable" });
  } catch (error) {
    console.error("PATCH member failed", error);
    return NextResponse.json({ error: "Couldn't update profile." }, { status: 500 });
  }
}

// Delete an owned member and all dependent rows in one transaction.
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const { id } = await params;
    if (!id || typeof id !== "string") {
      return NextResponse.json({ error: "Invalid member id" }, { status: 400 });
    }

    return await prisma.$transaction(async (tx) => {
      const member = await tx.member.findUnique({ where: { id }, select: { user_id: true, selfUserId: true } });
      if (!member) return NextResponse.json({ success: true });
      if (resolveMemberAccessRole(user.id, { ...member, member_access: [] }) !== "OWNER") {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }

      // Remove children before their parent rows to respect foreign keys.
      const where = { member_id: id };
      const attachedRecords = await tx.healthRecord.findMany({
        where: { ...where, fileKey: { not: null } },
        select: { fileKey: true },
      });
      await tx.reminderLog.deleteMany({ where: { reminder: where } });
      await tx.shareAccessLog.deleteMany({ where: { share_link: where } });
      await tx.medicine.deleteMany({ where });
      await tx.reminder.deleteMany({ where });
      await tx.shareLink.deleteMany({ where });
      await tx.healthMetric.deleteMany({ where });
      await tx.incident.deleteMany({ where });
      await tx.careHomeShare.deleteMany({ where });
      await tx.healthRecord.deleteMany({ where });
      await tx.member.delete({ where: { id } });
      // Delete each original only if no remaining record references it.
      const fileKeys = [...new Set(attachedRecords.flatMap((record) => record.fileKey ? [record.fileKey] : []))];
      for (const fileKey of fileKeys) {
        const remainingReferences = await tx.healthRecord.count({ where: { fileKey } });
        if (remainingReferences === 0) await deleteMedicalFiles(fileKey);
      }
      return NextResponse.json({ success: true });
    }, { isolationLevel: "Serializable", timeout: 20000 });
  } catch (err) {
    console.error("[member/delete] unexpected:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Server error" },
      { status: 500 }
    );
  }
}
