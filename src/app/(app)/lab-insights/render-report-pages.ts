import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from "pdfjs-dist";
import type { PageFailureReason } from "@/app/api/lab-insights/extraction-meta";

export type PreparedReportPage = { pageNum: number; totalPages: number } & (
  { kind: "text"; text: string } | { kind: "image"; dataUrl: string }
);
type RenderFailureReason = Extract<PageFailureReason, "Render timed out" | "Render failed">;

const PAGE_RENDER_TIMEOUT_MS = 15_000;
const MIN_PAGE_TEXT_LENGTH = 80;
const SAME_ROW_TOLERANCE = 3;

async function extractReportPageText(page: PDFPageProxy) {
  const content = await page.getTextContent();
  const items = content.items.flatMap((item) => {
    if (!("str" in item) || !item.str.trim()) return [];
    return [{ text: item.str, x: item.transform[4], y: item.transform[5], width: item.width }];
  });
  // PDF coordinates start at the bottom of the page. Group nearby baselines
  // before sorting each row left to right to keep table cells together.
  items.sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: (typeof items)[] = [];
  for (const item of items) {
    const row = rows[rows.length - 1];
    if (!row || Math.abs(row[0].y - item.y) > SAME_ROW_TOLERANCE) rows.push([item]);
    else row.push(item);
  }
  return rows.map((row) => {
    row.sort((a, b) => a.x - b.x);
    return row.map((item, index) => {
      if (!index) return item.text;
      const previous = row[index - 1];
      const gap = item.x - previous.x - previous.width;
      // Keep adjacent text fragments together and separate distant table cells.
      const separator = gap > 8 ? "\t" : gap > 0.5 ? " " : "";
      return separator + item.text;
    }).join("");
  }).join("\n").trim();
}

async function prepareReportPageWithTimeout(document: PDFDocumentProxy, pageNum: number, imageOnly = false): Promise<PreparedReportPage> {
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let page: PDFPageProxy | undefined;
  let canvas: HTMLCanvasElement | undefined;
  let renderTask: RenderTask | undefined;

  async function preparePage(): Promise<PreparedReportPage> {
    page = await document.getPage(pageNum);
    // The worker may return a page after the timeout. Do not start a late render.
    if (timedOut) {
      page.cleanup();
      throw new Error("Render timed out");
    }
    // Text first: use the PDF's text layer whenever it contains enough content.
    let text = "";
    try {
      if (!imageOnly) text = await extractReportPageText(page);
    } catch (error) {
      console.warn(`Could not read text on PDF page ${pageNum}:`, error);
    }
    if (timedOut) throw new Error("Render timed out");
    if (text.length >= MIN_PAGE_TEXT_LENGTH) {
      return { kind: "text", pageNum, totalPages: document.numPages, text };
    }

    // Image fallback: render a scanned or text-poor page as a compact JPEG.
    const originalViewport = page.getViewport({ scale: 1 });
    const scale = Math.min(1.5, 1600 / Math.max(originalViewport.width, originalViewport.height));
    const viewport = page.getViewport({ scale });
    canvas = window.document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const canvasContext = canvas.getContext("2d");
    if (!canvasContext) throw new Error("Couldn't prepare a PDF page.");
    renderTask = page.render({ canvas, canvasContext, viewport, background: "#ffffff" });
    await renderTask.promise;
    if (timedOut) throw new Error("Render timed out");

    let dataUrl = canvas.toDataURL("image/jpeg", 0.75);
    // Keep each image well within the deployed API's request body limit.
    if (dataUrl.length > 1_900_000) dataUrl = canvas.toDataURL("image/jpeg", 0.65);
    if (dataUrl.length > 1_900_000) throw new Error("PDF page image is too large.");
    return { kind: "image", pageNum, totalPages: document.numPages, dataUrl };
  }

  // Bound both page loading and rendering. Cancel a stuck render without waiting
  // for the worker so the next original page can start immediately.
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      reject(new Error("Render timed out"));
    }, PAGE_RENDER_TIMEOUT_MS);
  });
  try {
    return await Promise.race([preparePage(), timeout]);
  } finally {
    clearTimeout(timer);
    try {
      if (timedOut) renderTask?.cancel();
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
      page?.cleanup();
    } catch (error) {
      // Cleanup errors must not replace the original page timeout or stop the loop.
      console.warn(`PDF page ${pageNum} cleanup failed:`, error);
    }
  }
}

// Prepare the complete PDF, or just the failed pages that need to be read again.
export async function prepareCombinedReportPages(
  file: File,
  onPage: (page: PreparedReportPage) => Promise<void | "render-image">,
  onProgress: (pageNum: number, totalPages: number, completed: number, total: number) => void,
  onFailure: (pageNum: number, reason: RenderFailureReason) => void,
  pageNumbers?: number[],
  expectedTotalPages?: number,
) {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  const loadingTask = pdfjs.getDocument({ data: await file.arrayBuffer() });
  let openTimer: ReturnType<typeof setTimeout> | undefined;
  try {
    const document = await Promise.race([
      loadingTask.promise,
      new Promise<never>((_, reject) => {
        openTimer = setTimeout(() => reject(new Error("PDF opening timed out")), PAGE_RENDER_TIMEOUT_MS);
      }),
    ]);
    clearTimeout(openTimer);
    if (expectedTotalPages !== undefined && document.numPages !== expectedTotalPages) {
      throw new Error("The saved PDF page count has changed. Reload the Timeline before retrying.");
    }
    const pages = pageNumbers ?? Array.from({ length: document.numPages }, (_, index) => index + 1);
    for (const [index, pageNum] of pages.entries()) {
      onProgress(pageNum, document.numPages, index, pages.length);
      try {
        const page = await prepareReportPageWithTimeout(document, pageNum);
        // A text layer can contain only a letterhead above a handwritten prescription.
        const fallback = await onPage(page);
        if (page.kind === "text" && fallback === "render-image") {
          await onPage(await prepareReportPageWithTimeout(document, pageNum, true));
        }
      } catch (error) {
        const reason = error instanceof Error && error.message === "Render timed out" ? "Render timed out" : "Render failed";
        onFailure(pageNum, reason);
        console.warn(`Could not render PDF page ${pageNum}:`, error);
      }
    }
    return document.numPages;
  } finally {
    clearTimeout(openTimer);
    // Worker teardown can also stall. Start cleanup without blocking extraction.
    void loadingTask.destroy().catch((error) => console.warn("PDF cleanup failed:", error));
  }
}
