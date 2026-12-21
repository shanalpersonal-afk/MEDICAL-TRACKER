import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { getMemberAccessRole, memberAccessWhere } from "@/lib/auth/member-access";
import { prisma } from "@/lib/db/prisma";

export const maxDuration = 60;

type Context = { params: Promise<{ id: string; recordId: string }> };

// Only contact UploadThing storage hosts, including any redirect destination.
function isUploadThingFileUrl(url: URL) {
  const host = url.hostname.toLowerCase();
  return url.protocol === "https:" && !url.username && !url.password && !url.port && (
    host === "utfs.io" || host.endsWith(".ufs.sh") ||
    host === "uploadthing.com" || host.endsWith(".uploadthing.com")
  );
}

async function fetchSavedPdf(fileUrl: string) {
  let url = new URL(fileUrl);
  const signal = AbortSignal.timeout(45_000);
  for (let redirects = 0; redirects <= 3; redirects++) {
    if (!isUploadThingFileUrl(url)) throw new Error("Invalid storage URL");
    const response = await fetch(url, { cache: "no-store", redirect: "manual", signal });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      await response.body?.cancel();
      if (!location) throw new Error("Invalid storage redirect");
      url = new URL(location, url);
      continue;
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new Error("Original file unavailable");
    }
    const contentType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (contentType && contentType !== "application/pdf" && contentType !== "application/octet-stream") {
      await response.body.cancel();
      throw new Error("Original file is not a PDF");
    }
    return response.body;
  }
  throw new Error("Too many storage redirects");
}

// Stream the authorized original from storage through the same app origin.
export async function GET(_request: Request, { params }: Context) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id, recordId } = await params;
  try {
    const role = await getMemberAccessRole(user.id, user.email, id);
    if (role !== "OWNER" && role !== "EDITOR" && role !== "VIEWER") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const record = await prisma.healthRecord.findFirst({
      where: { id: recordId, member_id: id, is_deleted: false, member: memberAccessWhere(user.id, user.email) },
      select: { fileUrl: true, fileMimeType: true },
    });
    if (!record?.fileUrl) return NextResponse.json({ error: "Original file not found." }, { status: 404 });
    if (record.fileMimeType !== "application/pdf") {
      return NextResponse.json({ error: "Only saved PDFs can be read again." }, { status: 415 });
    }
    const body = await fetchSavedPdf(record.fileUrl);
    return new Response(body, { headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": 'inline; filename="report.pdf"',
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    } });
  } catch {
    return NextResponse.json({ error: "Couldn't download the saved PDF. Please try again." }, { status: 502 });
  }
}
