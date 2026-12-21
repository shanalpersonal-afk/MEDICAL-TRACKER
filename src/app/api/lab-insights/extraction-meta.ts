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
