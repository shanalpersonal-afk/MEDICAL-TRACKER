import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { getUserFromRequest } from "@/lib/supabase/auth-cache";
import { canWriteMember, getMemberAccessRole } from "@/lib/auth/member-access";
import { sameDayCheckSchema, type SameDayDuplicates } from "@/lib/lab/overlap";
import { findSameDayDuplicates } from "@/lib/lab/same-day-reports";

export async function POST(request: NextRequest) {
  try {
    const user = await getUserFromRequest(request);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const parsed = sameDayCheckSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Check the member and report date." }, { status: 400 });
    const check = parsed.data;
    if (!canWriteMember(await getMemberAccessRole(user.userId, user.email, check.memberId))) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const matches = await findSameDayDuplicates(prisma, check);
    const result: SameDayDuplicates = {
      biomarkers: [...matches.biomarkers.values()].map(({ canonicalName, value, valueText, unit }) => ({
        canonicalName, value, valueText, unit,
      })),
      diagnosticReportTypes: [...new Set(check.diagnosticReportTypes)].filter((type) => matches.diagnostics.has(type.toLowerCase())),
    };
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ error: "Couldn't check for overlapping reports." }, { status: 500 });
  }
}
