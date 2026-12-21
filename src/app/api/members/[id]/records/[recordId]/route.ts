import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db/prisma";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { canWriteMember, getMemberAccessRole, memberAccessWhere } from "@/lib/auth/member-access";

type Context = { params: Promise<{ id: string; recordId: string }> };
const recordUpdateSchema = z.object({ title: z.string().trim().min(1).max(200) });

export async function GET(_request: NextRequest, { params }: Context) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id, recordId } = await params;
  const record = await prisma.healthRecord.findFirst({
    where: { id: recordId, member_id: id, is_deleted: false, member: memberAccessWhere(user.id, user.email) },
  });
  if (!record) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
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
    if (!parsed.success) return NextResponse.json({ error: "Enter a record title." }, { status: 400 });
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
  return prisma.$transaction(async (tx) => {
    const role = await getMemberAccessRole(user.id, user.email, id, tx);
    if (!canWriteMember(role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    const deleted = await tx.healthRecord.updateMany({
      where: { id: recordId, member_id: id, is_deleted: false },
      data: { is_deleted: true },
    });
    if (!deleted.count) return NextResponse.json({ error: "Record not found" }, { status: 404 });
    return NextResponse.json({ success: true });
  });
}
