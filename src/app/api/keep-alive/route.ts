import { NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";

// Report database connectivity for the existing scheduled health check.
export async function GET() {
  try {
    const count = await prisma.member.count();

    return NextResponse.json({
      status: "alive",
      members: count || 0,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return NextResponse.json(
      { status: "error", message: err instanceof Error ? err.message : "Unknown error" },
      { status: 500 }
    );
  }
}
