import { z } from "zod";

export const pageFailureReasonSchema = z.enum([
  "Render timed out",
  "Render failed",
  "Request timed out",
  "Request failed",
  "Request not attempted",
]);

export type PageFailureReason = z.infer<typeof pageFailureReasonSchema>;

// Every original page belongs to exactly one audit category.
export const extractionMetaSchema = z.object({
  totalPages: z.number().int().positive(),
  extractedPages: z.array(z.number().int().positive()),
  noMedicalDataPages: z.array(z.number().int().positive()),
  failedPages: z.array(z.number().int().positive()),
  failedPageReasons: z.record(z.string(), pageFailureReasonSchema).optional(),
  status: z.enum(["complete", "partial"]),
}).refine((meta) => {
  const pages = [...meta.extractedPages, ...meta.noMedicalDataPages, ...meta.failedPages];
  return pages.length === meta.totalPages && new Set(pages).size === meta.totalPages
    && pages.every((page) => page <= meta.totalPages)
    && meta.status === (meta.failedPages.length ? "partial" : "complete")
    && Object.keys(meta.failedPageReasons ?? {}).every((page) => meta.failedPages.some((failedPage) => String(failedPage) === page));
});

export type ExtractionMeta = z.infer<typeof extractionMetaSchema>;

// Preserve pages already read and apply successful retries only to missing pages.
export function mergeRetriedExtractionMeta(previous: ExtractionMeta, retry: ExtractionMeta): ExtractionMeta {
  const extracted = new Set(previous.extractedPages);
  const noMedicalData = new Set(previous.noMedicalDataPages);
  const retriedExtracted = new Set(retry.extractedPages);
  const retriedEmpty = new Set(retry.noMedicalDataPages);
  const failedPages: number[] = [];
  const failedPageReasons: Record<string, PageFailureReason> = {};
  for (const page of previous.failedPages) {
    if (retriedExtracted.has(page)) extracted.add(page);
    else if (retriedEmpty.has(page)) noMedicalData.add(page);
    else {
      failedPages.push(page);
      failedPageReasons[page] = retry.failedPageReasons?.[page] ?? previous.failedPageReasons?.[page] ?? "Request not attempted";
    }
  }
  return {
    totalPages: previous.totalPages,
    extractedPages: [...extracted].sort((a, b) => a - b),
    noMedicalDataPages: [...noMedicalData].sort((a, b) => a - b),
    failedPages: failedPages.sort((a, b) => a - b),
    ...(failedPages.length ? { failedPageReasons } : {}),
    status: failedPages.length ? "partial" : "complete",
  };
}
