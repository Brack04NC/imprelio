import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';

GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();

const maxRenderedPdfPages = 12;

export async function renderOriginalPdf(blob: Blob, target: HTMLElement, signal: AbortSignal, selectedPage?: number) {
  const data = new Uint8Array(await blob.arrayBuffer());
  signal.throwIfAborted();
  const loading = getDocument({ data, useSystemFonts: true, stopAtErrors: true });
  const stop = () => { void loading.destroy().catch(() => undefined); };
  signal.addEventListener('abort', stop, { once: true });
  try {
    const pdf = await loading.promise;
    if (selectedPage !== undefined && (!Number.isInteger(selectedPage) || selectedPage < 1 || selectedPage > pdf.numPages)) {
      throw new Error('La pagina richiesta non è disponibile.');
    }
    if (selectedPage === undefined && pdf.numPages > maxRenderedPdfPages) throw new Error('PDF con troppe pagine per l’anteprima.');
    for (let number = selectedPage ?? 1; number <= (selectedPage ?? pdf.numPages); number++) {
      signal.throwIfAborted();
      const page = await pdf.getPage(number);
      const original = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(1.6, 1220 / original.width, 1580 / original.height) });
      const canvas = target.ownerDocument.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', `Pagina ${number} di ${pdf.numPages}`);
      const render = page.render({ canvas, viewport, background: '#fff' });
      const cancel = () => render.cancel();
      signal.addEventListener('abort', cancel, { once: true });
      try { await render.promise; }
      finally { signal.removeEventListener('abort', cancel); page.cleanup(); }
      signal.throwIfAborted();
      const paper = target.ownerDocument.createElement('section');
      paper.className = 'paper';
      paper.append(canvas);
      target.append(paper);
    }
  } finally {
    signal.removeEventListener('abort', stop);
    if (!signal.aborted) await loading.destroy();
  }
}
