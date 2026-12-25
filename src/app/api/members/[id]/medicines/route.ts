import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { canWriteMember, getMemberAccessRole } from "@/lib/auth/member-access";

import { uploadedMedicalFileSchema, verifyMedicalFileReceipt } from "@/app/api/uploadthing/medical-file";
import { prescriptionSpecialties } from "@/app/api/extract/prescription/specialties";

type Context = { params: Promise<{ id: string }> };
const privateHeaders = { "Cache-Control": "private, no-store" };
const courseTypeSchema = z.enum(["long_term", "short_term"]);
const visitDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
});
const savePrescriptionSchema = z.object({
  id: z.string().uuid(),
  source: z.enum(["prescription", "manual"]),
  specialty: z.enum(prescriptionSpecialties).nullish(),
  attachment: uploadedMedicalFileSchema.optional(),
  doctorName: z.string().trim().max(240),
  visitDate: visitDateSchema,
  visitSummary: z.string().trim().max(10000),
  medicines: z.array(z.object({
    name: z.string().trim().min(1).max(240),
    dosage: z.string().trim().max(240),
    frequency: z.string().trim().max(240),
    durationText: z.string().trim().max(240),
    courseType: courseTypeSchema,
  })).min(1).max(100),
});

export async function GET(_request: NextRequest, { params }: Context) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const { id } = await params;
    return await prisma.$transaction(async (tx) => {
      if (!await getMemberAccessRole(user.id, user.email, id, tx)) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      const rows = await tx.medicine.findMany({
        where: { member_id: id, is_deleted: false },
        include: { record: { select: { specialty: true, doctor_name: true, visit_date: true, notes: true, tags: true } } },
        orderBy: [{ created_at: "desc" }, { id: "asc" }],
      });
      // Keep legacy medicine fields compatible and use visit metadata for older prescriptions.
      const medicines = rows.map((row) => ({
        id: row.id,
        memberId: row.member_id,
        healthRecordId: row.healthRecordId ?? (row.record.tags.includes("member_medicines") ? null : row.record_id),
        name: row.name,
        dosage: row.dosage ?? "",
        frequency: row.frequency ?? "",
        durationText: row.duration ?? "",
        courseType: row.courseType === "short_term" ? "short_term" : "long_term",
        isActive: row.is_active,
        specialty: row.specialty ?? row.record.specialty,
        doctorName: row.doctorName ?? row.record.doctor_name ?? "",
        prescribedDate: row.prescribedDate ?? row.record.visit_date ?? row.start_date ?? "",
        visitSummary: row.record.notes ?? "",
      }));
      return NextResponse.json({ medicines }, { headers: privateHeaders });
    }, { isolationLevel: "Serializable" });
  } catch (error) {
    console.error("GET member medicines failed", error);
    return NextResponse.json({ error: "Couldn't load medicines." }, { status: 500 });
  }
}

export async function POST(request: NextRequest, { params }: Context) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const { id } = await params;
    const parsed = savePrescriptionSchema.safeParse(await request.json().catch(() => null));
    return await prisma.$transaction(async (tx) => {
      if (!canWriteMember(await getMemberAccessRole(user.id, user.email, id, tx))) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      if (!parsed.success) return NextResponse.json({ error: "Enter a valid visit date and at least one named medicine." }, { status: 400 });
      const { id: recordId, source, doctorName, visitDate, visitSummary, medicines, attachment } = parsed.data;
      const specialty = parsed.data.specialty ?? null;
      const fileFields = attachment ? verifyMedicalFileReceipt(attachment, { userId: user.id, memberId: id, recordId }) : undefined;
      if (attachment && (!fileFields || source !== "prescription")) {
        return NextResponse.json({ error: "Invalid original file receipt." }, { status: 400 });
      }
      const title = source === "prescription" ? "Prescription" : "Medicine entry";
      const reviewedMedicines = medicines.map((medicine) => ({
        name: medicine.name,
        dosage: medicine.dosage || null,
        frequency: medicine.frequency || null,
        duration: medicine.durationText || null,
        courseType: medicine.courseType,
        specialty,
        doctorName: doctorName || null,
        prescribedDate: visitDate,
      }));
      // The record and all reviewed medicines are saved together. A stable record ID makes retries safe.
      const existing = await tx.healthRecord.findUnique({ where: { id: recordId } });
      if (existing) {
        if (existing.member_id !== id || existing.is_deleted || !existing.tags.includes("member_medicines")) {
          return NextResponse.json({ error: "This record ID is already in use." }, { status: 409 });
        }
        const savedMedicines = await tx.medicine.findMany({
          where: { record_id: recordId, member_id: id },
          select: { name: true, dosage: true, frequency: true, duration: true, courseType: true, doctorName: true, prescribedDate: true, specialty: true },
        });
        const medicineSignatures = (rows: typeof savedMedicines) => rows.map((row) => JSON.stringify([row.name, row.dosage, row.frequency, row.duration, row.courseType, row.doctorName, row.prescribedDate, row.specialty])).sort();
        if (existing.specialty !== specialty) {
          return NextResponse.json({ error: "This prescription was already saved with a different specialty." }, { status: 409 });
        }
        if ((fileFields && existing.fileKey && existing.fileKey !== fileFields.fileKey) || existing.title !== title || existing.doctor_name !== (doctorName || null) || existing.visit_date !== visitDate || existing.notes !== (visitSummary || null) ||
            JSON.stringify(medicineSignatures(savedMedicines)) !== JSON.stringify(medicineSignatures(reviewedMedicines))) {
          return NextResponse.json({ error: "This prescription was already saved with different details. Reopen the profile to see the saved medicines." }, { status: 409 });
        }
        if (fileFields && !existing.fileKey) await tx.healthRecord.update({ where: { id: recordId }, data: fileFields });
        return NextResponse.json({ healthRecordId: recordId }, { headers: privateHeaders });
      }
      await tx.healthRecord.create({ data: {
        id: recordId,
        member_id: id,
        type: "prescription",
        title,
        specialty,
        doctor_name: doctorName || null,
        visit_date: visitDate,
        notes: visitSummary || null,
        tags: ["member_medicines"],
        ...fileFields,
      } });
      await tx.medicine.createMany({ data: reviewedMedicines.map((medicine) => ({
        record_id: recordId,
        healthRecordId: source === "prescription" ? recordId : null,
        member_id: id,
        ...medicine,
        start_date: visitDate,
        is_active: true,
      })) });
      return NextResponse.json({ healthRecordId: recordId }, { status: 201, headers: privateHeaders });
    }, { isolationLevel: "Serializable" });
  } catch (error) {
    console.error("POST member medicines failed", error);
    return NextResponse.json({ error: "Couldn't save medicines. Please try again." }, { status: 500 });
  }
}

async function changeMedicineStatus(request: NextRequest, { params }: Context, action: "stop" | "delete") {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const { id } = await params;
    const medicineId = request.nextUrl.searchParams.get("medicineId");
    return await prisma.$transaction(async (tx) => {
      if (!canWriteMember(await getMemberAccessRole(user.id, user.email, id, tx))) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      if (!medicineId) return NextResponse.json({ error: "Choose a medicine." }, { status: 400 });
      const medicine = await tx.medicine.findFirst({ where: { id: medicineId, member_id: id } });
      if (!medicine) return NextResponse.json({ error: "Medicine not found." }, { status: 404 });
      if (action === "stop" && (medicine.is_deleted || medicine.courseType !== "long_term")) {
        return NextResponse.json({ error: "Only long-term medicines can be stopped." }, { status: 400 });
      }
      await tx.medicine.update({ where: { id: medicine.id }, data: {
        is_active: false,
        ...(action === "delete" ? { is_deleted: true } : {}),
      } });
      return NextResponse.json({ success: true }, { headers: privateHeaders });
    }, { isolationLevel: "Serializable" });
  } catch (error) {
    console.error("Change medicine status failed", error);
    return NextResponse.json({ error: "Couldn't update medicine. Please try again." }, { status: 500 });
  }
}

export function PATCH(request: NextRequest, context: Context) {
  return changeMedicineStatus(request, context, "stop");
}

export function DELETE(request: NextRequest, context: Context) {
  return changeMedicineStatus(request, context, "delete");
}
