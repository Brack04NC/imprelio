import type { PDFPageProxy } from 'pdfjs-dist';
import type Tesseract from 'tesseract.js';

const ocrAssets = '/document-ocr/v1';
export const maxOcrPages = 4;
export const maxRecognitionDimension = 2450;
export type Progress = (message: string) => void;
export type Recognize = (canvas: HTMLCanvasElement, blocks?: boolean) => Promise<Tesseract.Page>;

export function abortable<T>(promise: Promise<T>, signal?: AbortSignal) {
  if (!signal) return promise;
  return new Promise<T>((resolve, reject) => {
    const cancel = () => reject(signal.reason ?? new DOMException('Lettura annullata.', 'AbortError'));
    if (signal.aborted) cancel();
    else signal.addEventListener('abort', cancel, { once: true });
    void promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel));
  });
}

export async function withOcr<T>(onProgress: Progress, signal: AbortSignal | undefined, work: (recognize: Recognize) => Promise<T>) {
  let worker: Tesseract.Worker | undefined;
  const cancel = () => { void worker?.terminate(); };
  signal?.addEventListener('abort', cancel, { once: true });
  async function recognize(canvas: HTMLCanvasElement, blocks = false) {
    signal?.throwIfAborted();
    if (!worker) {
      onProgress('Caricamento del riconoscimento testo…');
      const { createWorker, OEM, PSM } = await import('tesseract.js');
      signal?.throwIfAborted();
      const pending = new Promise<Tesseract.Worker>((resolve, reject) => {
        void createWorker(['ita', 'eng'], OEM.LSTM_ONLY, {
          workerPath: `${ocrAssets}/worker.min.js`,
          corePath: `${ocrAssets}/tesseract-core-lstm.wasm.js`,
          langPath: ocrAssets,
          cachePath: 'imprelio-document-ocr-v1',
          workerBlobURL: false,
          errorHandler: reject,
          logger: ({ status, progress }) => {
            if (!signal?.aborted && status === 'recognizing text') onProgress(`Riconoscimento del testo… ${Math.round(progress * 100)}%`);
          },
        }).then(resolve, reject);
      });
      void pending.then(lateWorker => { if (signal?.aborted) void lateWorker.terminate(); }, () => {});
      worker = await abortable(pending, signal);
      await abortable(worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO }), signal);
    }
    const result = await abortable(worker.recognize(canvas, {}, blocks ? { blocks: true } : undefined), signal);
    return result.data;
  }

  try { return await work(recognize); }
  finally {
    signal?.removeEventListener('abort', cancel);
    await worker?.terminate();
  }
}

export function makeCanvas(width: number, height: number) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) throw new Error('Dimensioni dell’immagine non valide.');
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(width);
  canvas.height = Math.ceil(height);
  return canvas;
}

export async function recognizePdfPage(page: PDFPageProxy, recognize: Recognize, blocks = false, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const original = page.getViewport({ scale: 1 });
  const scale = Math.min(3, maxRecognitionDimension / Math.max(original.width, original.height));
  const viewport = page.getViewport({ scale });
  const canvas = makeCanvas(viewport.width, viewport.height);
  try {
    const render = page.render({ canvas, viewport });
    const cancel = () => render.cancel();
    signal?.addEventListener('abort', cancel, { once: true });
    try { await render.promise; }
    finally { signal?.removeEventListener('abort', cancel); }
    signal?.throwIfAborted();
    const data = await recognize(canvas, blocks);
    return { data, width: canvas.width, height: canvas.height };
  } finally {
    canvas.width = canvas.height = 0;
  }
}
