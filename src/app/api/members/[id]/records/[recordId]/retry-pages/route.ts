import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { Prisma, type HealthRecord } from "@prisma/client";
import { getAuthenticatedUser } from "@/lib/auth/session";
import { canWriteMember, getMemberAccessRole } from "@/lib/auth/member-access";
import { prisma } from "@/lib/db/prisma";
import { buildReviewedLabRecord, reviewedLabReportSchema } from "@/lib/lab/review";
import { normalizeBiomarkerName } from "@/lib/lab/normalize";
import { duplicateModeSchema, type ReportSaveSummary } from "@/lib/lab/overlap";
import { findSameDayDuplicates, uniqueReviewedBiomarkers, upsertBiomarkerReadingsForDate, upsertDiagnosticReportForDate } from "@/lib/lab/same-day-reports";
import { extractionMetaSchema, mergeRetriedExtractionMeta } from "@/app/api/lab-insights/extraction-meta";
import { diagnosticReportSchema, type DiagnosticReport } from "@/app/api/lab-insights/diagnostic/diagnostic-report";

export const maxDuration = 60;

const retryMissingPagesSchema = z.object({
  fileUrl: z.string().min(1),
  fileKey: z.string().nullable(),
  previousMeta: extractionMetaSchema,
  extractionMeta: extractionMetaSchema,
  report: reviewedLabReportSchema.optional(),
  diagnosticSections: z.array(diagnosticReportSchema).default([]),
  mode: duplicateModeSchema,
});

type Context = { params: Promise<{ id: string; recordId: string }> };

class RetryPageConflict extends Error {}

const storedLabNotesSchema = z.object({
  _type: z.literal("lab_analysis_v1"),
  markers: z.array(z.object({ name: z.string(), status: z.string().nullish(), value: z.string().optional() }).passthrough()),
}).passthrough();

function readStoredLabNotes(notes: string | null | undefined) {
  try {
    const parsed = storedLabNotesSchema.safeParse(JSON.parse(notes ?? ""));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

// Combine new diagnostic findings with the stored report, including continuations.
function mergeDiagnosticFindings(previous: DiagnosticReport, next: DiagnosticReport): DiagnosticReport {
  return {
    ...previous,
    facilityName: previous.facilityName || next.facilityName,
    keyFindings: [...new Set([...previous.keyFindings, ...next.keyFindings])],
    impression: [...new Set([previous.impression, next.impression].flatMap((text) => text.split("\n").map((line) => line.trim())).filter(Boolean))].join("\n"),
  };
}

function readStoredDiagnosticReport(record: HealthRecord, report: DiagnosticReport): DiagnosticReport | null {
  try {
    const notes = JSON.parse(record.notes ?? "");
    if (notes._type !== "diagnostic_report_v1" || !Array.isArray(notes.keyFindings) ||
        !notes.keyFindings.every((finding: unknown) => typeof finding === "string")) return null;
    return {
      reportType: report.reportType,
      reportDate: report.reportDate,
      facilityName: typeof notes.facilityName === "string" ? notes.facilityName : record.hospital_name ?? "",
      keyFindings: notes.keyFindings,
      impression: typeof notes.impression === "string" ? notes.impression : "",
    };
  } catch {
    return null;
  }
}

// Save reviewed findings and the updated page audit as one database transaction.
export async function POST(request: Request, { params }: Context) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id, recordId } = await params;
  const parsed = retryMissingPagesSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Check the reviewed dates, findings and page results." }, { status: 400 });
  const input = parsed.data;
  try {
    const result = await prisma.$transaction(async (tx) => {
      if (!canWriteMember(await getMemberAccessRole(user.id, user.email, id, tx))) {
        return { status: 403 as const, error: "Forbidden" };
      }
      const source = await tx.healthRecord.findFirst({ where: { id: recordId, member_id: id, is_deleted: false } });
      if (!source?.fileUrl || source.fileMimeType !== "application/pdf") {
        return { status: 404 as const, error: "Saved PDF not found." };
      }
      const previous = extractionMetaSchema.safeParse(source.extractionMeta);
      if (source.fileUrl !== input.fileUrl || source.fileKey !== input.fileKey || !previous.success ||
          previous.data.status !== "partial" || JSON.stringify(previous.data) !== JSON.stringify(input.previousMeta)) {
        return { status: 409 as const, error: "This report has changed. Reload the Timeline before retrying again." };
      }
      // Validate that no previously successful page has been moved into another category.
      const extractionMeta = mergeRetriedExtractionMeta(previous.data, input.extractionMeta);
      if (JSON.stringify(extractionMeta) !== JSON.stringify(input.extractionMeta) ||
          ((input.report?.markers.length || input.diagnosticSections.length) && extractionMeta.extractedPages.length === previous.data.extractedPages.length)) {
        return { status: 400 as const, error: "Invalid retry page results." };
      }

      const fileFields = { fileUrl: source.fileUrl, fileKey: source.fileKey, fileName: source.fileName, fileMimeType: source.fileMimeType };
      const originals = await tx.healthRecord.findMany({
        where: { member_id: id, is_deleted: false, ...(source.fileKey ? { fileKey: source.fileKey } : { fileUrl: source.fileUrl, fileKey: null }) },
        orderBy: [{ created_at: "asc" }, { id: "asc" }],
      });
      const summary: ReportSaveSummary = { addedCount: 0, updatedCount: 0, skippedCount: 0 };
      const affectedRecordIds = new Set<string>();

      if (input.report?.markers.length) {
        const report = input.report;
        const markers = uniqueReviewedBiomarkers(report);
        const { biomarkers } = await findSameDayDuplicates(tx, {
          memberId: id, reportDate: report.reportDate, canonicalNames: markers.map((marker) => marker.canonicalName), diagnosticReportTypes: [],
        });
        const markersToSave = markers.filter((marker) => input.mode === "update" || !biomarkers.has(marker.canonicalName.toLowerCase()));
        if (markersToSave.length) {
          const fields = buildReviewedLabRecord({ ...report, markers: markersToSave });
          // Extend the original lab card when it contains compatible structured notes.
          const existing = originals.find((record) => record.type === "lab_report" && record.visit_date?.slice(0, 10) === report.reportDate && readStoredLabNotes(record.notes));
          const oldNotes = readStoredLabNotes(existing?.notes);
          const newNotes = readStoredLabNotes(fields.notes);
          let labRecordId: string;
          if (existing && oldNotes && newNotes) {
            const combined = new Map(oldNotes.markers.map((marker) => [normalizeBiomarkerName(marker.name).toLowerCase(), marker]));
            for (const marker of newNotes.markers) combined.set(normalizeBiomarkerName(marker.name).toLowerCase(), marker);
            const merged = [...combined.values()];
            const diagnosis = merged.filter((marker) => marker.status && marker.status !== "normal").map((marker) => `${marker.name}: ${marker.value ?? ""}`).join(", ");
            await tx.healthRecord.update({ where: { id: existing.id }, data: {
              notes: JSON.stringify({ ...oldNotes, ...newNotes, markers: merged, summary: `${merged.length} saved lab results.`, patient_summary: "" }),
              diagnosis: diagnosis || null,
            } });
            labRecordId = existing.id;
          } else {
            // A newly discovered lab section receives its own record with the saved original.
            const labRecord = await tx.healthRecord.create({ data: { member_id: id, ...fields, ...fileFields, extractionMeta } });
            labRecordId = labRecord.id;
          }
          affectedRecordIds.add(labRecordId);
          const saved = await upsertBiomarkerReadingsForDate(tx, report, id, labRecordId, input.mode, biomarkers);
          summary.addedCount += saved.addedCount;
          summary.updatedCount += saved.updatedCount;
          summary.skippedCount += saved.skippedCount;
        } else {
          summary.skippedCount += markers.length;
        }
      }

      // Group multiple retried sections of the same type and date before upserting.
      const byDateAndType = new Map<string, DiagnosticReport>();
      for (const report of input.diagnosticSections) {
        const key = `${report.reportDate}:${report.reportType}`;
        const existing = byDateAndType.get(key);
        byDateAndType.set(key, existing ? mergeDiagnosticFindings(existing, report) : report);
      }
      for (const report of byDateAndType.values()) {
        const { diagnostics } = await findSameDayDuplicates(tx, {
          memberId: id, reportDate: report.reportDate, canonicalNames: [], diagnosticReportTypes: [report.reportType],
        });
        const match = diagnostics.get(report.reportType.toLowerCase());
        const existing = match ? await tx.healthRecord.findUnique({ where: { id: match.id } }) : null;
        const oldReport = existing ? readStoredDiagnosticReport(existing, report) : null;
        // Keep existing impressions and findings; a recovered page may be a continuation.
        if (existing && !oldReport) {
          throw new RetryPageConflict("An existing diagnostic report could not be merged. Reload and review it first.");
        }
        const merged = oldReport ? mergeDiagnosticFindings(oldReport, report) : report;
        const saved = await upsertDiagnosticReportForDate(tx, id, randomUUID(), merged, undefined, "update");
        // Keep another original's attachment and audit intact when its report matched the same day.
        if (saved.action === "added" || !existing?.fileUrl) {
          await tx.healthRecord.update({ where: { id: saved.id }, data: { ...fileFields, extractionMeta, ...(existing ? { title: existing.title } : {}) } });
        } else if (existing) {
          await tx.healthRecord.update({ where: { id: saved.id }, data: {
            title: existing.title,
            fileUrl: existing.fileUrl, fileKey: existing.fileKey, fileName: existing.fileName, fileMimeType: existing.fileMimeType,
            extractionMeta: existing.extractionMeta ?? Prisma.DbNull,
          } });
        }
        affectedRecordIds.add(saved.id);
        if (saved.action === "added") summary.addedCount++;
        else if (saved.action === "updated") summary.updatedCount++;
        else summary.skippedCount++;
      }

      // Every active card referencing this PDF shares its page audit. Never regress a sibling's successful pages.
      for (const original of originals) {
        const audit = extractionMetaSchema.safeParse(original.extractionMeta);
        if (!audit.success || audit.data.totalPages !== extractionMeta.totalPages) continue;
        const merged = mergeRetriedExtractionMeta(audit.data, extractionMeta);
        await tx.healthRecord.update({ where: { id: original.id }, data: { extractionMeta: merged } });
        affectedRecordIds.add(original.id);
      }
      const records = await tx.healthRecord.findMany({ where: { id: { in: [...affectedRecordIds] }, member_id: id, is_deleted: false } });
      return { status: 200 as const, extractionMeta, records, ...summary };
    }, { isolationLevel: "Serializable", timeout: 30_000 });
    if (result.status !== 200) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof RetryPageConflict) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034") {
      return NextResponse.json({ error: "The report changed while saving. Reload the Timeline and retry." }, { status: 409 });
    }
    console.error("Retry missing pages save failed:", error instanceof Error ? error.message : String(error));
    return NextResponse.json({ error: "Couldn't save the recovered pages. Please try again." }, { status: 500 });
  }
}
