import { createRequire } from 'node:module';
import { dirname, join, sep } from 'node:path';
import { createCanvas, GlobalFonts, loadImage, type Canvas, type Image } from '@napi-rs/canvas';
import sharp from 'sharp';
import { documentMaxBytes, type DocumentMime } from './document-intake.ts';

const maxWidth = 1440;
const maxHeight = 1800;
const maxInputPixels = 40_000_000;
const fontFamily = 'Imprelio Preview Sans';
const nativeRequire = createRequire(import.meta.url);
let pdfAssetRoot: string | undefined;
let fontRegistered = false;

type OriginalBytes = { bytes: Uint8Array; mime_type: DocumentMime; watermark: string };
type RangedPdf = { size: number; mime_type: 'application/pdf'; watermark: string; readRange: (start: number, end: number) => Promise<Uint8Array> };
export type DocumentPreviewFile = OriginalBytes | RangedPdf;

export class DocumentPreviewError extends Error {
  readonly status: 404 | 422 | 503;

  constructor(message: string, status: DocumentPreviewError['status']) {
    super(message);
    this.status = status;
  }
}

function ensureAssets() {
  try {
    pdfAssetRoot ??= dirname(nativeRequire.resolve(/* webpackIgnore: true */ /* turbopackIgnore: true */ 'pdfjs-dist/package.json'));
    if (!fontRegistered) {
      fontRegistered = GlobalFonts.registerFromPath(join(pdfAssetRoot, 'standard_fonts', 'LiberationSans-Regular.ttf'), fontFamily) !== null;
    }
    if (!fontRegistered) throw new Error('Watermark font unavailable');
    return pdfAssetRoot;
  } catch {
    throw new DocumentPreviewError('Il visualizzatore non è disponibile. Riprova.', 503);
  }
}

function rasterSize(width: number, height: number) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new DocumentPreviewError('La pagina ha dimensioni non valide.', 422);
  }
  const scale = Math.min(2, maxWidth / width, maxHeight / height);
  return {
    scale,
    width: Math.min(maxWidth, Math.max(1, Math.ceil(width * scale))),
    height: Math.min(maxHeight, Math.max(1, Math.ceil(height * scale))),
  };
}

function hasExpectedHeader({ bytes, mime_type }: OriginalBytes) {
  const view = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (mime_type === 'application/pdf') return view.subarray(0, 1024).includes('%PDF-');
  if (mime_type === 'image/jpeg') return view[0] === 0xff && view[1] === 0xd8 && view[2] === 0xff;
  if (mime_type === 'image/png') return view.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
  return mime_type === 'image/webp' && view.toString('ascii', 0, 4) === 'RIFF' && view.toString('ascii', 8, 12) === 'WEBP';
}

function watermarkText(raw: string) {
  const clean = raw.replace(/[\p{Cc}\p{Cf}\p{Z}]+/gu, ' ').trim();
  return Array.from(clean).slice(0, 140).join('');
}

async function paintWatermark(source: Canvas | Image, watermark: string) {
  const width = Math.max(360, source.width);
  const height = Math.max(240, source.height);
  const canvas = createCanvas(width, height);
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);
  context.drawImage(source, Math.floor((width - source.width) / 2), Math.floor((height - source.height) / 2));

  const detail = watermarkText(watermark);
  const diagonal = Math.hypot(width, height);
  const headingSize = Math.min(30, Math.max(18, Math.round(Math.min(width, height) / 42)));
  const detailSize = Math.round(headingSize * 0.7);
  const labelWidth = Math.min(490, Math.round(width * 0.72));
  const horizontalStep = labelWidth + 72;
  const verticalStep = headingSize * 5;
  context.translate(width / 2, height / 2);
  context.rotate(-Math.PI / 7);
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.lineJoin = 'round';
  context.lineWidth = 1.8;
  context.strokeStyle = 'rgba(255, 255, 255, 0.78)';
  context.fillStyle = 'rgba(23, 41, 65, 0.45)';
  for (let row = -Math.ceil(diagonal / verticalStep); row <= Math.ceil(diagonal / verticalStep); row++) {
    for (let column = -Math.ceil(diagonal / horizontalStep); column <= Math.ceil(diagonal / horizontalStep); column++) {
      const x = column * horizontalStep + (row % 2 ? horizontalStep * 0.5 : 0);
      const y = row * verticalStep;
      context.font = `bold ${headingSize}px "${fontFamily}"`;
      context.strokeText('Imprelio · Documento condiviso', x, y, labelWidth);
      context.fillText('Imprelio · Documento condiviso', x, y, labelWidth);
      if (detail) {
        context.font = `${detailSize}px "${fontFamily}"`;
        context.strokeText(detail, x, y + headingSize, labelWidth);
        context.fillText(detail, x, y + headingSize, labelWidth);
      }
    }
  }
  return Uint8Array.from(await canvas.encode('jpeg', 87));
}

async function renderPdf(file: DocumentPreviewFile, pageNumber: number, root: string, signal?: AbortSignal) {
  const { getDocument, PDFDataRangeTransport } = await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ 'pdfjs-dist/legacy/build/pdf.mjs')
    .catch(() => { throw new DocumentPreviewError('Il visualizzatore PDF non è disponibile. Riprova.', 503); });
  signal?.throwIfAborted();
  const block = 128 * 1024;
  const transfer = new AbortController();
  const working = signal ? AbortSignal.any([signal, transfer.signal]) : transfer.signal;
  let rangeFailure: DocumentPreviewError | undefined;
  let input;
  if ('bytes' in file) input = { data: Uint8Array.from(file.bytes) };
  else {
    const first = await file.readRange(0, Math.min(file.size, block));
    if (!hasExpectedHeader({ ...file, bytes: first })) throw new DocumentPreviewError('Firma PDF non valida.', 422);
    // PDF.js transfers ArrayBuffers to its worker. Hand it a copy so cached ranges stay readable.
    const range = new PDFDataRangeTransport(file.size, Uint8Array.from(first), true);
    range.requestDataRange = (start, end) => {
      if (working.aborted) return;
      // The PDF.js transport only accepts bytes. Finish an unsuccessful stream with empty
      // ranges so it can release its worker normally. Its result is always discarded below.
      const requested = rangeFailure ? Promise.resolve(new Uint8Array(end - start)) : file.readRange(start, end);
      void requested.catch(() => {
        rangeFailure = new DocumentPreviewError('Originale temporaneamente non disponibile.', 503);
        return new Uint8Array(end - start);
      }).then(bytes => {
        if (!working.aborted) range.onDataRange(start, Uint8Array.from(bytes));
      });
    };
    input = { range, length: file.size, rangeChunkSize: block, disableAutoFetch: true, disableStream: true };
  }
  working.throwIfAborted();
  const loading = getDocument({
    ...input, stopAtErrors: true, useWorkerFetch: false,
    useSystemFonts: false, maxImageSize: maxInputPixels, canvasMaxAreaInBytes: 64 * 1024 * 1024,
    standardFontDataUrl: join(root, 'standard_fonts') + sep, cMapUrl: join(root, 'cmaps') + sep,
    wasmUrl: join(root, 'wasm') + sep, iccUrl: join(root, 'iccs') + sep,
  });
  let disposal: Promise<void> | undefined;
  const dispose = () => disposal ??= loading.destroy().catch(() => {});
  // PDF.js does not reject a pending document promise in all range-cancellation paths.
  let rejectPending!: (reason: unknown) => void;
  const interrupted = new Promise<never>((_, reject) => { rejectPending = reject; });
  interrupted.catch(() => {});
  const abort = () => { rejectPending(working.reason); };
  working.addEventListener('abort', abort, { once: true });
  try {
    const pdf = await Promise.race([loading.promise, interrupted]);
    working.throwIfAborted();
    if (rangeFailure) throw rangeFailure;
    if (pageNumber > pdf.numPages) throw new DocumentPreviewError('Pagina non disponibile.', 404);
    const page = await Promise.race([pdf.getPage(pageNumber), interrupted]);
    if (rangeFailure) throw rangeFailure;
    const original = page.getViewport({ scale: 1 });
    const size = rasterSize(original.width, original.height);
    const viewport = page.getViewport({ scale: size.scale });
    const canvas = createCanvas(size.width, size.height);
    const render = page.render({ canvas: canvas as unknown as HTMLCanvasElement, viewport, background: '#fff' });
    const stopRender = () => render.cancel();
    signal?.addEventListener('abort', stopRender, { once: true });
    try { await Promise.race([render.promise, interrupted]); }
    finally { signal?.removeEventListener('abort', stopRender); page.cleanup(); }
    signal?.throwIfAborted();
    if (rangeFailure) throw rangeFailure;
    const bytes = await paintWatermark(canvas, file.watermark);
    signal?.throwIfAborted();
    return { bytes, pages: pdf.numPages };
  } catch (error) {
    working.throwIfAborted();
    throw rangeFailure ?? error;
  } finally {
    working.removeEventListener('abort', abort);
    transfer.abort();
    await dispose();
  }
}

export async function renderDocumentSharePreview(file: DocumentPreviewFile, page: number, signal?: AbortSignal) {
  if (!Number.isSafeInteger(page) || page < 1 || (file.mime_type !== 'application/pdf' && page !== 1)) {
    throw new DocumentPreviewError('Pagina non disponibile.', 404);
  }
  const size = 'bytes' in file ? file.bytes.byteLength : file.size;
  if (!Number.isSafeInteger(size) || size < 1 || size > documentMaxBytes || ('bytes' in file && !hasExpectedHeader(file))) {
    throw new DocumentPreviewError('Il file non è valido per la visualizzazione.', 422);
  }
  signal?.throwIfAborted();
  const root = ensureAssets();
  try {
    if (file.mime_type === 'application/pdf') return await renderPdf(file, page, root, signal);

    const image = sharp(Buffer.from(file.bytes.buffer, file.bytes.byteOffset, file.bytes.byteLength), {
      limitInputPixels: maxInputPixels, animated: false, failOn: 'error',
    });
    const resized = await image.autoOrient().resize({ width: maxWidth, height: maxHeight, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#fff' }).png().timeout({ seconds: 12 }).toBuffer();
    signal?.throwIfAborted();
    const bytes = await paintWatermark(await loadImage(resized), file.watermark);
    signal?.throwIfAborted();
    return { bytes, pages: 1 };
  } catch (error) {
    if (error instanceof DocumentPreviewError) throw error;
    signal?.throwIfAborted();
    if (error instanceof Error && error.name === 'PasswordException') {
      throw new DocumentPreviewError('Il PDF è protetto da password. Chiedi al mittente una copia visualizzabile.', 422);
    }
    throw new DocumentPreviewError('Il file non può essere visualizzato. Chiedi al mittente una copia compatibile.', 422);
  }
}
