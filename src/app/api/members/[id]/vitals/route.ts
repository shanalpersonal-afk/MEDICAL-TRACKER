import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { canWriteMember, getMemberAccessRole } from "@/lib/auth/member-access";
import { createMetricValue, normalizeVitalReading, STORED_VITAL_TYPES, vitalInputSchema, type VitalReading } from "./vitals-model";

type Context = { params: Promise<{ id: string }> };
const privateHeaders = { "Cache-Control": "private, no-store" };

export async function GET(_request: NextRequest, { params }: Context) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const { id } = await params;
    return await prisma.$transaction(async (tx) => {
      if (!await getMemberAccessRole(user.id, user.email, id, tx)) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      const metrics = await tx.healthMetric.findMany({
        where: { member_id: id, is_deleted: false, type: { in: STORED_VITAL_TYPES } },
        orderBy: [{ recorded_at: "asc" }, { created_at: "asc" }, { id: "asc" }],
      });
      const vitals = metrics.map(normalizeVitalReading).filter((reading): reading is VitalReading => reading !== null);
      // Normalize older date strings before sorting, including readings recorded on the same day.
      vitals.sort((a, b) => a.recordedAt.localeCompare(b.recordedAt));
      return NextResponse.json({ vitals }, { headers: privateHeaders });
    }, { isolationLevel: "Serializable" });
  } catch (error) {
    console.error("GET member vitals failed", error);
    return NextResponse.json({ error: "Couldn't load home vitals." }, { status: 500 });
  }
}

export async function POST(request: NextRequest, { params }: Context) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const { id } = await params;
    const parsed = vitalInputSchema.safeParse(await request.json().catch(() => null));
    return await prisma.$transaction(async (tx) => {
      const role = await getMemberAccessRole(user.id, user.email, id, tx);
      if (!canWriteMember(role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        const field = issue?.path[0];
        const message = field === "systolic" ? "Enter systolic pressure between 1 and 350 mmHg."
          : field === "diastolic" && issue.code !== "custom" ? "Enter diastolic pressure between 1 and 250 mmHg."
          : field === "recordedAt" ? "Enter a valid reading date and time."
          : issue?.code === "custom" || field === "notes" ? issue.message : "Enter a valid vital reading.";
        return NextResponse.json({ error: message }, { status: 400 });
      }
      const reading = parsed.data;
      const recordedAt = reading.recordedAt ? new Date(reading.recordedAt) : new Date();
      if (!Number.isFinite(recordedAt.getTime())) return NextResponse.json({ error: "Enter a valid reading date and time." }, { status: 400 });
      const data = {
        member_id: id,
        type: reading.type,
        value: createMetricValue(reading),
        recorded_at: recordedAt.toISOString(),
        notes: reading.notes || null,
      };

      // A client reading ID makes retrying the same submission safe after a network failure.
      const existing = reading.id ? await tx.healthMetric.findUnique({ where: { id: reading.id } }) : null;
      if (existing) {
        const saved = normalizeVitalReading(existing);
        const expected = normalizeVitalReading({ ...data, id: existing.id });
        if (existing.member_id !== id || existing.is_deleted || !saved || !expected ||
            saved.type !== expected.type || JSON.stringify(saved.value) !== JSON.stringify(expected.value) ||
            (reading.recordedAt && saved.recordedAt !== expected.recordedAt) || saved.notes !== expected.notes) {
          return NextResponse.json({ error: "This reading ID is already in use." }, { status: 409 });
        }
        return NextResponse.json({ vital: saved }, { headers: privateHeaders });
      }
      const metric = await tx.healthMetric.create({ data: { ...data, ...(reading.id ? { id: reading.id } : {}) } });
      return NextResponse.json({ vital: normalizeVitalReading(metric) }, { status: 201, headers: privateHeaders });
    }, { isolationLevel: "Serializable" });
  } catch (error) {
    console.error("POST member vitals failed", error);
    return NextResponse.json({ error: "Couldn't save the reading. Please try again." }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, { params }: Context) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const { id } = await params;
    const vitalId = request.nextUrl.searchParams.get("vitalId");
    return await prisma.$transaction(async (tx) => {
      const role = await getMemberAccessRole(user.id, user.email, id, tx);
      if (!canWriteMember(role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      if (!vitalId) return NextResponse.json({ error: "Choose a reading to delete." }, { status: 400 });
      // Soft-delete the specific reading, including both BP values, by its unique ID.
      const existing = await tx.healthMetric.findFirst({
        where: { id: vitalId, member_id: id, type: { in: STORED_VITAL_TYPES } },
        select: { id: true, is_deleted: true },
      });
      if (!existing) return NextResponse.json({ error: "Reading not found." }, { status: 404 });
      if (!existing.is_deleted) await tx.healthMetric.update({ where: { id: existing.id }, data: { is_deleted: true } });
      return NextResponse.json({ success: true }, { headers: privateHeaders });
    }, { isolationLevel: "Serializable" });
  } catch (error) {
    console.error("DELETE member vitals failed", error);
    return NextResponse.json({ error: "Couldn't delete the reading. Please try again." }, { status: 500 });
  }
}
