import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { canWriteMember, getMemberAccessRole } from "@/lib/auth/member-access";
import { prisma } from "@/lib/db/prisma";
import { normalizeBaselineEntries } from "../../medical-baseline";

const baselineList = z.array(z.string()).transform(normalizeBaselineEntries);
const baselinePatch = z.object({
  allergies: baselineList.optional(),
  chronicConditions: baselineList.optional(),
  pastSurgeries: baselineList.optional(),
}).strict().refine(data => Object.keys(data).length > 0);

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const { id } = await params;
    const parsed = baselinePatch.safeParse(await request.json().catch(() => null));

    // Check access and save the supplied lists in the same transaction.
    return await prisma.$transaction(async tx => {
      const role = await getMemberAccessRole(user.id, user.email, id, tx);
      if (!canWriteMember(role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      if (!parsed.success) return NextResponse.json({ error: "Invalid medical baseline" }, { status: 400 });

      const { allergies, chronicConditions, pastSurgeries } = parsed.data;
      await tx.member.update({
        where: { id, is_deleted: false },
        data: { allergies, chronicConditions, chronic_conditions: chronicConditions, pastSurgeries },
      });
      return NextResponse.json({ success: true });
    }, { isolationLevel: "Serializable" });
  } catch (error) {
    console.error("PATCH member baseline failed", error);
    return NextResponse.json({ error: "Couldn't save medical baseline." }, { status: 500 });
  }
}
