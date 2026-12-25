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
const clinicalTextSchema = z.string().trim().max(10000);
const clinicalListSchema = z.array(clinicalTextSchema).default([]).transform((entries) => entries.filter(Boolean));
const medicineText = z.string().trim().max(240);
const medicineFields = z.object({
  name: medicineText.min(1),
  dosage: medicineText,
  frequency: medicineText,
  timing: medicineText.nullish(),
  durationText: medicineText,
  courseType: courseTypeSchema,
});
const editMedicineSchema = medicineFields.extend({
  doctorName: medicineText.nullable(),
  specialty: z.union([z.enum(prescriptionSpecialties), z.literal("")]).nullable(),
}).partial().strict().refine((fields) => Object.keys(fields).length > 0);

const savePrescriptionSchema = z.object({
  id: z.string().uuid(),
  source: z.enum(["prescription", "manual"]),
  specialty: z.enum(prescriptionSpecialties).nullish(),
  attachment: uploadedMedicalFileSchema.optional(),
  doctorName: z.string().trim().max(240),
  facilityName: z.string().trim().max(240).default(""),
  visitDate: visitDateSchema,
  visitSummary: clinicalTextSchema.default(""),
  diagnosis: clinicalTextSchema.default(""),
  chiefComplaints: clinicalListSchema,
  clinicalNotes: clinicalTextSchema.optional(),
  testsAdvised: clinicalListSchema,
  instructions: clinicalListSchema,
  followUpDate: z.union([visitDateSchema, z.literal("")]).default(""),
  medicines: z.array(medicineFields).max(100),
});

// Compare JSON values independently of PostgreSQL's key ordering on save retries.
function matchesStoredVisitDetails(stored: unknown, reviewed: Record<string, unknown>) {
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return false;
  const details = stored as Record<string, unknown>;
  return Object.keys(reviewed).every((key) => JSON.stringify(details[key]) === JSON.stringify(reviewed[key]));
}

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
        timing: row.timing ?? "",
        durationText: row.duration ?? "",
        courseType: row.courseType === "short_term" ? "short_term" : "long_term",
        isActive: row.is_active,
        specialty: (row.specialty ?? row.record.specialty) || null,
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
      if (!parsed.success) return NextResponse.json({ error: "Check the visit and follow-up dates, field lengths and medicine names." }, { status: 400 });
      const { id: recordId, source, doctorName, facilityName, visitDate, visitSummary, medicines, attachment,
        diagnosis, chiefComplaints, clinicalNotes, testsAdvised, instructions, followUpDate } = parsed.data;
      const specialty = parsed.data.specialty ?? null;
      const fileFields = attachment ? verifyMedicalFileReceipt(attachment, { userId: user.id, memberId: id, recordId }) : undefined;
      if (attachment && (!fileFields || source !== "prescription")) {
        return NextResponse.json({ error: "Invalid original file receipt." }, { status: 400 });
      }
      // Only an original medical file can be saved without any medicine rows.
      const isConsultation = medicines.length === 0;
      if (isConsultation && !fileFields) {
        return NextResponse.json({ error: "Attach the original consultation file or enter a medicine." }, { status: 400 });
      }
      const title = isConsultation ? "Outpatient Consultation" : source === "prescription" ? "Prescription" : "Medicine entry";
      const structuredData = {
        chiefComplaints, clinicalNotes: clinicalNotes ?? visitSummary, diagnosis, testsAdvised, instructions, followUpDate,
      };
      const notes = structuredData.clinicalNotes || null;
      const reviewedMedicines = medicines.map((medicine) => ({
        name: medicine.name,
        dosage: medicine.dosage || null,
        frequency: medicine.frequency || null,
        timing: medicine.timing || null,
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
          select: { name: true, dosage: true, frequency: true, timing: true, duration: true, courseType: true, doctorName: true, prescribedDate: true, specialty: true },
        });
        const medicineSignatures = (rows: typeof savedMedicines) => rows.map((row) => JSON.stringify([row.name, row.dosage, row.frequency, row.timing, row.duration, row.courseType, row.doctorName, row.prescribedDate, row.specialty])).sort();
        if (existing.specialty !== specialty) {
          return NextResponse.json({ error: "This prescription was already saved with a different specialty." }, { status: 409 });
        }
        const matchesVisit = existing.structuredData === null
          ? !diagnosis && !chiefComplaints.length && !testsAdvised.length && !instructions.length && !followUpDate
          : matchesStoredVisitDetails(existing.structuredData, structuredData);
        if ((fileFields && existing.fileKey && existing.fileKey !== fileFields.fileKey) || existing.title !== title ||
            existing.doctor_name !== (doctorName || null) || existing.visit_date !== visitDate || existing.notes !== notes ||
            existing.facilityName !== (facilityName || null) || existing.diagnosis !== (diagnosis || null) || !matchesVisit ||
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
        // Keep the existing timeline and export fields populated alongside the structured visit.
        doctor_name: doctorName || null,
        doctorName: doctorName || null,
        hospital_name: facilityName || null,
        facilityName: facilityName || null,
        diagnosis: diagnosis || null,
        structuredData,
        visit_date: visitDate,
        notes,
        tags: isConsultation ? ["member_medicines", "outpatient_consultation"] : ["member_medicines"],
        ...fileFields,
      } });
      if (reviewedMedicines.length) {
        await tx.medicine.createMany({ data: reviewedMedicines.map((medicine) => ({
          record_id: recordId,
          healthRecordId: source === "prescription" ? recordId : null,
          member_id: id,
          ...medicine,
          start_date: visitDate,
          is_active: true,
        })) });
      }
      return NextResponse.json({ healthRecordId: recordId }, { status: 201, headers: privateHeaders });
    }, { isolationLevel: "Serializable" });
  } catch (error) {
    console.error("POST member medicines failed", error);
    return NextResponse.json({ error: "Couldn't save this visit. Please try again." }, { status: 500 });
  }
}

async function updateMemberMedicine(request: NextRequest, { params }: Context, method: "PATCH" | "DELETE") {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const { id } = await params;
    const medicineId = request.nextUrl.searchParams.get("medicineId");
    const isEdit = method === "PATCH" && request.body !== null;
    const edit = isEdit ? editMedicineSchema.safeParse(await request.json().catch(() => null)) : undefined;
    return await prisma.$transaction(async (tx) => {
      if (!canWriteMember(await getMemberAccessRole(user.id, user.email, id, tx))) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      if (!medicineId) return NextResponse.json({ error: "Choose a medicine." }, { status: 400 });
      const medicine = await tx.medicine.findFirst({ where: { id: medicineId, member_id: id } });
      if (!medicine) return NextResponse.json({ error: "Medicine not found." }, { status: 404 });

      // A bodyless PATCH stops a long-term medicine. An edit changes only the supplied fields.
      if (edit) {
        if (!edit.success) return NextResponse.json({ error: "Check the medicine details." }, { status: 400 });
        if (medicine.is_deleted) return NextResponse.json({ error: "Medicine not found." }, { status: 404 });
        const { durationText, timing, doctorName, specialty, ...fields } = edit.data;
        await tx.medicine.update({ where: { id: medicine.id }, data: {
          ...fields,
          duration: durationText === undefined ? undefined : durationText || null,
          timing: timing === undefined ? undefined : timing || null,
          // An explicit blank overrides the linked visit's doctor or specialty.
          doctorName: doctorName === null ? "" : doctorName,
          specialty: specialty === null ? "" : specialty,
        } });
      } else {
        if (method === "PATCH" && (medicine.is_deleted || medicine.courseType !== "long_term")) {
          return NextResponse.json({ error: "Only long-term medicines can be stopped." }, { status: 400 });
        }
        await tx.medicine.update({ where: { id: medicine.id }, data: {
          is_active: false,
          ...(method === "DELETE" ? { is_deleted: true } : {}),
        } });
      }
      return NextResponse.json({ success: true }, { headers: privateHeaders });
    }, { isolationLevel: "Serializable" });
  } catch (error) {
    console.error("Update member medicine failed", error);
    return NextResponse.json({ error: "Couldn't update medicine. Please try again." }, { status: 500 });
  }
}

export function PATCH(request: NextRequest, context: Context) {
  return updateMemberMedicine(request, context, "PATCH");
}

export function DELETE(request: NextRequest, context: Context) {
  return updateMemberMedicine(request, context, "DELETE");
}
