import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from "pdfjs-dist";
import type { PageFailureReason } from "@/app/api/lab-insights/extraction-meta";

export type RenderedReportPage = { pageNum: number; totalPages: number; dataUrl: string };
type RenderFailureReason = Extract<PageFailureReason, "Render timed out" | "Render failed">;

const PAGE_RENDER_TIMEOUT_MS = 15_000;

async function renderReportPageWithTimeout(document: PDFDocumentProxy, pageNum: number) {
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let page: PDFPageProxy | undefined;
  let canvas: HTMLCanvasElement | undefined;
  let renderTask: RenderTask | undefined;

  async function renderPage() {
    page = await document.getPage(pageNum);
    // The worker may return a page after the timeout. Do not start a late render.
    if (timedOut) {
      page.cleanup();
      throw new Error("Render timed out");
    }
    const originalViewport = page.getViewport({ scale: 1 });
    const scale = Math.min(3, 2200 / Math.max(originalViewport.width, originalViewport.height));
    const viewport = page.getViewport({ scale });
    canvas = window.document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const canvasContext = canvas.getContext("2d");
    if (!canvasContext) throw new Error("Couldn't prepare a PDF page.");
    renderTask = page.render({ canvas, canvasContext, viewport, background: "#ffffff" });
    await renderTask.promise;
    if (timedOut) throw new Error("Render timed out");

    let dataUrl = canvas.toDataURL("image/jpeg", 0.85);
    // Keep two images within the deployed API's request body limit.
    if (dataUrl.length > 1_900_000) dataUrl = canvas.toDataURL("image/jpeg", 0.65);
    if (dataUrl.length > 1_900_000) throw new Error("PDF page image is too large.");
    return dataUrl;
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
    return await Promise.race([renderPage(), timeout]);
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

// Render the complete PDF, or just the pages whose images could not be prepared.
export async function renderCombinedReportPages(
  file: File,
  onPage: (page: RenderedReportPage) => Promise<void>,
  onProgress: (pageNum: number, totalPages: number, completed: number, total: number) => void,
  onFailure: (pageNum: number, reason: RenderFailureReason) => void,
  pageNumbers?: number[],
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
    const pages = pageNumbers ?? Array.from({ length: document.numPages }, (_, index) => index + 1);
    for (const [index, pageNum] of pages.entries()) {
      onProgress(pageNum, document.numPages, index, pages.length);
      try {
        const dataUrl = await renderReportPageWithTimeout(document, pageNum);
        await onPage({ pageNum, totalPages: document.numPages, dataUrl });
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
