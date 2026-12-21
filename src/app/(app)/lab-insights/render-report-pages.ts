export type RenderedReportPage = { pageNum: number; totalPages: number; dataUrl: string };

// Render the complete PDF, or just the pages whose images could not be prepared.
export async function renderCombinedReportPages(
  file: File,
  onPage: (page: RenderedReportPage) => Promise<void>,
  onProgress: (rendered: number, total: number) => void,
  pageNumbers?: number[],
) {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  const document = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
  try {
    const pages = pageNumbers ?? Array.from({ length: document.numPages }, (_, index) => index + 1);
    for (const [index, pageNum] of pages.entries()) {
      try {
        const page = await document.getPage(pageNum);
        const originalViewport = page.getViewport({ scale: 1 });
        const scale = Math.min(3, 2200 / Math.max(originalViewport.width, originalViewport.height));
        const viewport = page.getViewport({ scale });
        const canvas = window.document.createElement("canvas");
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        try {
          const canvasContext = canvas.getContext("2d");
          if (!canvasContext) throw new Error("Couldn't prepare a PDF page.");
          await page.render({ canvas, canvasContext, viewport, background: "#ffffff" }).promise;
          let dataUrl = canvas.toDataURL("image/jpeg", 0.85);
          // Keep two images within the deployed API's request body limit.
          if (dataUrl.length > 1_900_000) dataUrl = canvas.toDataURL("image/jpeg", 0.65);
          if (dataUrl.length > 1_900_000) throw new Error("PDF page image is too large.");
          await onPage({ pageNum, totalPages: document.numPages, dataUrl });
        } finally {
          canvas.width = 0;
          canvas.height = 0;
          page.cleanup();
        }
      } catch (error) {
        console.warn(`Could not render PDF page ${pageNum}:`, error);
      } finally {
        onProgress(index + 1, pages.length);
      }
    }
    return document.numPages;
  } finally {
    await document.destroy();
  }
}
