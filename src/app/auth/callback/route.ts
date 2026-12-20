import { NextRequest, NextResponse } from "next/server";

// Old Supabase callback links return to the Google sign-in page.
export function GET(request: NextRequest) {
  return NextResponse.redirect(new URL("/login", request.url));
}
