import { NextRequest, NextResponse } from "next/server";
import { createRouteHandler } from "uploadthing/next";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { medicalFileRouter } from "./core";

const handlers = createRouteHandler({ router: medicalFileRouter });
export const GET = handlers.GET;

export async function POST(request: NextRequest) {
  // The SDK uses FORBIDDEN for middleware errors. Return 401 for a missing
  // session before upload initiation, while the SDK verifies callback signatures.
  if (request.nextUrl.searchParams.get("actionType") === "upload" && !await getAuthenticatedUser()) {
    return NextResponse.json({ message: "Sign in to upload a report." }, { status: 401 });
  }
  return handlers.POST(request);
}
