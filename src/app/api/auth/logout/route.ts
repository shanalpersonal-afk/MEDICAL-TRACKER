import { NextResponse } from "next/server";

// Auth.js handles sign-out and CSRF validation at /api/auth/signout.
export async function POST() {
  return NextResponse.json(
    { error: "Use Auth.js sign-out." },
    { status: 410 }
  );
}
