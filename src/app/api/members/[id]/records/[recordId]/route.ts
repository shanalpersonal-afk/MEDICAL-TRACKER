import { NextRequest, NextResponse } from "next/server";
import { readClinicalList, readStructuredData, timelineCategory } from "../timeline";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { canWriteMember, getMemberAccessRole, memberAccessWhere } from "@/lib/auth/member-access";

import { deleteMedicalFiles, getMedicalFileViewUrl } from "@/app/api/uploadthing/medical-file";

type Context = { params: Promise<{ id: string; recordId: string }> };
const recordUpdateSchema = z.union([
  z.object({ title: z.string().trim().min(1).max(200) }).strict(),
  z.object({ test: z.string().trim().min(1), completed: z.boolean() }).strict(),
]);

export async function GET(request: NextRequest, { params }: Context) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id, recordId } = await params;
  const record = await prisma.healthRecord.findFirst({
    where: { id: recordId, member_id: id, is_deleted: false, member: memberAccessWhere(user.id, user.email) },
  });
  if (!record) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  // File viewing rechecks member access before creating a short-lived private URL.
  if (request.nextUrl.searchParams.get("original") === "1") {
    if (!record.fileUrl) return NextResponse.json({ error: "Original file not found." }, { status: 404 });
    try {
      const url = record.fileKey ? await getMedicalFileViewUrl(record.fileKey) : record.fileUrl;
      return NextResponse.redirect(url, { headers: { "Cache-Control": "private, no-store" } });
    } catch {
      return NextResponse.json({ error: "Couldn't open the original file." }, { status: 502 });
    }
  }
  return NextResponse.json({ record }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function PATCH(request: NextRequest, { params }: Context) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id, recordId } = await params;
  const parsed = recordUpdateSchema.safeParse(await request.json().catch(() => null));
  return prisma.$transaction(async (tx) => {
    const role = await getMemberAccessRole(user.id, user.email, id, tx);
    if (!canWriteMember(role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    if (!parsed.success) return NextResponse.json({ error: "Invalid record update." }, { status: 400 });
    if ("test" in parsed.data) {
      const { test, completed } = parsed.data;
      // Lock the visit before merging checklist changes from different editors.
      const [record] = await tx.$queryRaw<{ type: string; tags: string[]; structuredData: unknown }[]>`
        SELECT type, tags, "structuredData" FROM health_records
        WHERE id = ${recordId} AND member_id = ${id} AND is_deleted = false
        FOR UPDATE
      `;
      if (!record) return NextResponse.json({ error: "Record not found" }, { status: 404 });
      const data = readStructuredData(record.structuredData);
      if (timelineCategory(record) !== "Visits & Rx" || !readClinicalList(data.testsAdvised).includes(test)) {
        return NextResponse.json({ error: "This test is not advised on this visit." }, { status: 400 });
      }
      const completedTests = new Set(readClinicalList(data.completedTests));
      if (completed) completedTests.add(test);
      else completedTests.delete(test);
      const saved = [...completedTests];
      await tx.healthRecord.update({
        where: { id: recordId, member_id: id, is_deleted: false },
        data: { structuredData: { ...data, completedTests: saved } as Prisma.InputJsonObject },
      });
      return NextResponse.json({ success: true, completedTests: saved });
    }
    const updated = await tx.healthRecord.updateMany({
      where: { id: recordId, member_id: id, is_deleted: false },
      data: parsed.data,
    });
    if (!updated.count) return NextResponse.json({ error: "Record not found" }, { status: 404 });
    return NextResponse.json({ success: true });
  });
}

export async function DELETE(_request: NextRequest, { params }: Context) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id, recordId } = await params;
  try {
    return await prisma.$transaction(async (tx) => {
      const role = await getMemberAccessRole(user.id, user.email, id, tx);
      if (!canWriteMember(role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      const record = await tx.healthRecord.findFirst({
        where: { id: recordId, member_id: id },
        select: { fileKey: true, is_deleted: true },
      });
      if (!record) return NextResponse.json({ error: "Record not found" }, { status: 404 });
      if (record.is_deleted && !record.fileKey) return NextResponse.json({ success: true });

      // Other records may share this original file. Remove it from storage
      // only when no other record references the key.
      await tx.healthRecord.update({
        where: { id: recordId, member_id: id },
        data: { is_deleted: true },
      });
      if (record.fileKey) {
        const remainingReferences = await tx.healthRecord.count({
          where: { fileKey: record.fileKey, id: { not: recordId } },
        });
        if (remainingReferences === 0) await deleteMedicalFiles(record.fileKey);
        await tx.healthRecord.update({
          where: { id: recordId, member_id: id },
          data: { fileKey: null, fileUrl: null, fileName: null, fileMimeType: null },
        });
      }
      return NextResponse.json({ success: true });
    }, { isolationLevel: "Serializable", timeout: 20000 });
  } catch (error) {
    console.error("Member record deletion failed", error instanceof Error ? error.message : String(error));
    return NextResponse.json({ error: "Couldn't delete the record and its original file. Please retry." }, { status: 502 });
  }
}
