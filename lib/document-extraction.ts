import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import { abortable, makeCanvas, maxOcrPages, maxRecognitionDimension, recognizePdfPage, withOcr, type Progress, type Recognize } from './document-ocr';
import { documentMaxBytes, documentMimeForName, type DocumentExtraction } from './document-intake';
import { parseDocumentText } from './document-extraction-fields';
import { estimatePlainText } from './estimate-import';

GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();

const maxPages = 100;

async function photoText(file: File, recognize: Recognize, signal?: AbortSignal) {
  const objectUrl = URL.createObjectURL(file);
  const image = new Image();
  image.src = objectUrl;
  try {
    await abortable(image.decode(), signal);
    const scale = Math.min(1, maxRecognitionDimension / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = makeCanvas(Math.max(1, image.naturalWidth * scale), Math.max(1, image.naturalHeight * scale));
    try {
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Riconoscimento immagine non disponibile.');
      context.fillStyle = 'white';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      return (await recognize(canvas)).text.trim();
    } finally { canvas.width = canvas.height = 0; }
  } finally { URL.revokeObjectURL(objectUrl); }
}

async function readPdf(file: File, recognize: Recognize, onProgress: Progress, signal?: AbortSignal) {
  const data = new Uint8Array(await abortable(file.arrayBuffer(), signal));
  const task = getDocument({ data, useSystemFonts: true, stopAtErrors: false });
  let destroyed = false;
  async function destroy() {
    if (destroyed) return;
    destroyed = true;
    try { await task.destroy(); } catch { /* A failed render can have released its worker already. */ }
  }
  const cancel = () => { void destroy(); };
  signal?.addEventListener('abort', cancel, { once: true });
  let text = '';
  let incomplete = false;
  try {
    const pdf = await abortable(task.promise, signal);
    const pages = Math.min(pdf.numPages, maxPages);
    incomplete = pdf.numPages > pages;
    let ocrPages = 0;
    for (let number = 1; number <= pages; number++) {
      signal?.throwIfAborted();
      onProgress(`Lettura pagina ${number} di ${pages}…`);
      const page = await abortable(pdf.getPage(number), signal);
      try {
        const content = await abortable(page.getTextContent(), signal);
        let block = estimatePlainText([{ number, items: content.items.flatMap(item => 'str' in item
          ? [{ text: item.str, x: item.transform[4], y: item.transform[5], width: item.width }] : []) }]);
        if (block.replace(/[^\p{L}\d]/gu, '').length < 18) {
          if (ocrPages < maxOcrPages) {
            ocrPages++;
            try {
              const { data } = await recognizePdfPage(page, recognize, false, signal);
              block = data.text.trim() || block;
            } catch {
              signal?.throwIfAborted();
              incomplete = true;
            }
          } else incomplete = true;
        }
        if (block) text += (text ? '\n\n' : '') + block;
      } catch {
        signal?.throwIfAborted();
        incomplete = true;
      } finally { page.cleanup(); }
    }
    return { text, incomplete };
  } catch (error) {
    signal?.throwIfAborted();
    if (text) return { text, incomplete: true };
    throw error;
  } finally {
    signal?.removeEventListener('abort', cancel);
    await destroy();
  }
}

export async function extractDocument(file: File, onProgress: Progress, signal?: AbortSignal): Promise<DocumentExtraction> {
  const mime = documentMimeForName(file.name);
  if (!mime || file.size === 0 || file.size > documentMaxBytes) throw new Error('Scegli un PDF, JPG, PNG o WebP di massimo 25 MB.');
  signal?.throwIfAborted();
  try {
    return await withOcr(onProgress, signal, async recognize => {
      const result = mime === 'application/pdf' ? await readPdf(file, recognize, onProgress, signal)
        : { text: await photoText(file, recognize, signal), incomplete: false };
      const extracted = parseDocumentText(result.text, file.name);
      return result.incomplete && extracted.status === 'extracted' ? { ...extracted, status: 'review' } : extracted;
    });
  } catch {
    signal?.throwIfAborted();
    return parseDocumentText('', file.name);
  }
}
