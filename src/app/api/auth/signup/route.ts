import { NextResponse } from "next/server";

export async function POST() {
  return NextResponse.json(
    { error: "Sign in with Google from the login page." },
    { status: 410 }
  );
}
