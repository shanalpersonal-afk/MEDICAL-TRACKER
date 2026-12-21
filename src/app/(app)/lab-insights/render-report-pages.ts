// Render the entire original PDF, including diagnostic pages at the end of a checkup.
export async function renderCombinedReportPages(
  file: File,
  onPage: (page: { pageNum: number; totalPages: number; dataUrl: string }) => Promise<void>,
  onProgress: (rendered: number, total: number) => void,
) {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  const document = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
  try {
    for (let pageNum = 1; pageNum <= document.numPages; pageNum++) {
      const page = await document.getPage(pageNum);
      const originalViewport = page.getViewport({ scale: 1 });
      // Keep printed tables legible while limiting the size of each Gemini request.
      const scale = Math.min(3, 2200 / Math.max(originalViewport.width, originalViewport.height));
      const viewport = page.getViewport({ scale });
      const canvas = window.document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      try {
        const canvasContext = canvas.getContext("2d");
        if (!canvasContext) throw new Error("Couldn't prepare a PDF page.");
        const renderParameters = { canvas, canvasContext, viewport, background: "#ffffff" };
        await page.render(renderParameters).promise;
        const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
        onProgress(pageNum, document.numPages);
        await onPage({ pageNum, totalPages: document.numPages, dataUrl });
      } finally {
        canvas.width = 0;
        canvas.height = 0;
        page.cleanup();
      }
    }
    return document.numPages;
  } finally {
    await document.destroy();
  }
}
