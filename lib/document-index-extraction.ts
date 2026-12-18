import { access } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, sep } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import type { PDFPageProxy } from 'pdfjs-dist';
import sharp from 'sharp';
import Tesseract from 'tesseract.js';
import { parseDocumentText } from './document-extraction-fields.ts';
import { documentMaxBytes } from './document-intake.ts';
import { estimatePlainText } from './estimate-import.ts';
import { cleanIndexText, DocumentIndexInputError, type IndexMetadata, type InvoiceFields,
  indexPageCountLimit, indexPageTextLimit, metadataKeywords, readDocx, readFatturaPa, readPhotoExif, readPhotoXmp,
  readPlainText, readXlsx } from './document-index-formats.ts';

export const documentExtractorVersion = '1';
const maxRasterPixels = 40_000_000;
const maxRasterSize = 2450;
const maxIndexedPageTimeMs = 22_000;

type Format = 'pdf' | 'image' | 'docx' | 'xlsx' | 'csv' | 'txt' | 'fatturapa';
export type DocumentIndexPage = { nativeText: string; ocrText: string; truncated: boolean };
type ExtractedDocument = {
  format: Format;
  pageCount: number;
  metadata: IndexMetadata;
  limited?: boolean;
  structured?: { invoices: InvoiceFields[]; partial: boolean };
  readPage(number: number, signal: AbortSignal): Promise<DocumentIndexPage>;
  close(): Promise<void>;
};
type PdfOps = typeof import('pdfjs-dist').OPS;
type Matrix = [number, number, number, number, number, number];

const localRequire = createRequire(import.meta.url);

async function abortable<T>(work: Promise<T>, signal: AbortSignal) {
  let interrupt: () => void = () => {};
  const aborted = new Promise<never>((_, reject) => {
    interrupt = () => reject(signal.reason);
    if (signal.aborted) interrupt();
    else signal.addEventListener('abort', interrupt, { once: true });
  });
  try { return await Promise.race([work, aborted]); }
  finally { signal.removeEventListener('abort', interrupt); }
}

class LocalOcr {
  #worker: Promise<Tesseract.Worker> | null = null;

  async #start() {
    const langPath = join(process.cwd(), 'public', 'document-ocr', 'v1');
    await Promise.all(['ita', 'eng'].map(code => access(join(langPath, code + '.traineddata.gz'))));
    // An absolute local language directory keeps document processing offline.
    return Tesseract.createWorker('ita+eng', Tesseract.OEM.LSTM_ONLY, { langPath, cacheMethod: 'none', errorHandler() {} });
  }

  async recognize(pixels: Buffer, signal: AbortSignal) {
    signal.throwIfAborted();
    try {
      this.#worker ??= this.#start();
      const worker = await abortable(this.#worker, signal);
      const recognized = await abortable(worker.recognize(pixels), signal);
      return recognized.data.text.trim();
    } catch (error) {
      await this.close();
      throw error;
    }
  }

  async close() {
    const pending = this.#worker;
    this.#worker = null;
    // A timed-out startup should not extend the function duration. Terminate once ready.
    if (pending) void pending.then(worker => worker.terminate()).catch(() => {});
  }
}

function scaleProduct(left: Matrix, right: Matrix): Matrix {
  const [a, b, c, d, x, y] = left;
  const [e, f, g, h, u, v] = right;
  return [a * e + c * f, b * e + d * f, a * g + c * h, b * g + d * h, a * u + c * v + x, b * u + d * v + y];
}

async function includesLargeRaster(page: PDFPageProxy, ops: PdfOps, signal: AbortSignal) {
  const list = await abortable(page.getOperatorList(), signal);
  const stack: Matrix[] = [];
  let transform: Matrix = [1, 0, 0, 1, 0, 0];
  const [left, bottom, right, top] = page.view;
  const threshold = Math.abs((right - left) * (top - bottom)) * 0.12;
  for (let i = 0; i < list.fnArray.length; i++) {
    const operation = list.fnArray[i];
    if (operation === ops.save || operation === ops.paintFormXObjectBegin) stack.push(transform);
    if (operation === ops.restore || operation === ops.paintFormXObjectEnd) transform = stack.pop() ?? transform;
    const input = list.argsArray[i];
    if (operation === ops.transform && input?.length === 6) transform = scaleProduct(transform, input as Matrix);
    if (operation === ops.paintFormXObjectBegin && input?.[0]?.length === 6) transform = scaleProduct(transform, input[0] as Matrix);
    if (operation === ops.paintImageXObject || operation === ops.paintInlineImageXObject || operation === ops.paintImageMaskXObject) {
      const area = Math.abs(transform[0] * transform[3] - transform[1] * transform[2]);
      if (area >= threshold) return true;
    }
  }
  return false;
}

function indexedPage(nativeText: string, ocrText = ''): DocumentIndexPage {
  return { nativeText: cleanIndexText(nativeText), ocrText: cleanIndexText(ocrText),
    truncated: nativeText.length > indexPageTextLimit || ocrText.length > indexPageTextLimit };
}

async function openPdf(bytes: Buffer, signal: AbortSignal): Promise<ExtractedDocument> {
  const { getDocument, OPS, AnnotationMode, PDFDateString, VerbosityLevel } = await import(
    /* webpackIgnore: true */ /* turbopackIgnore: true */ 'pdfjs-dist/legacy/build/pdf.mjs');
  const root = dirname(localRequire.resolve(/* webpackIgnore: true */ /* turbopackIgnore: true */ 'pdfjs-dist/package.json'));
  const load = getDocument({ data: Uint8Array.from(bytes), stopAtErrors: true, useWorkerFetch: false, useSystemFonts: false,
    maxImageSize: maxRasterPixels, canvasMaxAreaInBytes: 64 * 1024 * 1024, verbosity: VerbosityLevel.ERRORS,
    standardFontDataUrl: join(root, 'standard_fonts') + sep, cMapUrl: join(root, 'cmaps') + sep,
    wasmUrl: join(root, 'wasm') + sep, iccUrl: join(root, 'iccs') + sep });
  const ocr = new LocalOcr();
  async function close() {
    await ocr.close();
    await load.destroy().catch(() => {});
  }
  try {
    const pdf = await abortable(load.promise, signal);
    const state = await abortable(pdf.getMetadata(), signal).catch(error => {
      signal.throwIfAborted();
      if (error?.name === 'InvalidPDFException') throw error;
      return null;
    });
    const info = state?.info as Record<string, unknown> | undefined;
    function date(key: string) {
      const raw = info?.[key];
      return typeof raw === 'string' ? PDFDateString.toDateObject(raw)?.toISOString() : undefined;
    }
    const metadata = { title: cleanIndexText(info?.Title, 250), author: cleanIndexText(info?.Author, 250),
      description: cleanIndexText(info?.Subject, 1000), keywords: metadataKeywords(info?.Keywords),
      createdAt: date('CreationDate'), modifiedAt: date('ModDate') };
    return {
      format: 'pdf', pageCount: pdf.numPages, metadata, close,
      async readPage(number, outerSignal) {
        const working = AbortSignal.any([outerSignal, AbortSignal.timeout(maxIndexedPageTimeMs)]);
        const page = await abortable(pdf.getPage(number), working);
        try {
          const content = await abortable(page.getTextContent(), working);
          const items = content.items.flatMap(item => 'str' in item
            ? [{ text: item.str, x: item.transform[4], y: item.transform[5], width: item.width }] : []);
          const native = estimatePlainText([{ number, items }]);
          const needsOcr = native.replace(/[^\p{L}\d]/gu, '').length < 18 || await includesLargeRaster(page, OPS, working);
          if (!needsOcr) return indexedPage(native);
          const { width, height } = page.getViewport({ scale: 1 });
          if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) throw new DocumentIndexInputError('invalid_format');
          const viewport = page.getViewport({ scale: Math.min(3, maxRasterSize / Math.max(width, height)) });
          const canvas = createCanvas(Math.max(1, Math.ceil(viewport.width)), Math.max(1, Math.ceil(viewport.height)));
          const render = page.render({ canvas: canvas as unknown as HTMLCanvasElement, viewport,
            annotationMode: AnnotationMode.DISABLE, background: '#fff' });
          try { await abortable(render.promise, working); }
          finally { if (working.aborted) render.cancel(); }
          return indexedPage(native, await ocr.recognize(await canvas.encode('png'), working));
        } finally { page.cleanup(); }
      },
    };
  } catch (error) {
    await close();
    if (error instanceof Error && error.name === 'PasswordException') throw new DocumentIndexInputError('encrypted');
    if (error instanceof Error && error.name === 'InvalidPDFException') throw new DocumentIndexInputError('invalid_format');
    throw error;
  }
}

function imageKind(bytes: Buffer) {
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'jpeg';
  if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'png';
  return bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP' ? 'webp' : null;
}

async function openImage(bytes: Buffer, expected: string): Promise<ExtractedDocument> {
  const ocr = new LocalOcr();
  const options = { limitInputPixels: maxRasterPixels, failOn: 'warning' as const };
  const input = sharp(bytes, options);
  const image = await input.metadata();
  if (image.format !== expected) throw new DocumentIndexInputError('invalid_format');
  const comments = new Map((image.comments ?? []).map(({ keyword, text }) => [keyword.toLowerCase(), text]));
  const exif = readPhotoExif(image.exif);
  const xmp = readPhotoXmp(image.xmpAsString);
  const metadata = {
    title: cleanIndexText(comments.get('title'), 250) || xmp.title,
    author: cleanIndexText(comments.get('author'), 250) || xmp.author || exif.author,
    description: cleanIndexText(comments.get('description'), 1000) || xmp.description || exif.description,
    keywords: comments.has('keywords') ? metadataKeywords(comments.get('keywords')) : xmp.keywords,
    createdAt: cleanIndexText(comments.get('creation time'), 100) || xmp.createdAt || exif.createdAt,
    modifiedAt: xmp.modifiedAt || exif.modifiedAt,
    width: image.width, height: image.pageHeight ?? image.height, orientation: image.orientation,
  };
  return {
    format: 'image', pageCount: image.pages ?? 1, metadata, close: () => ocr.close(),
    async readPage(number, signal) {
      const working = AbortSignal.any([signal, AbortSignal.timeout(maxIndexedPageTimeMs)]);
      const output = sharp(bytes, { ...options, page: number - 1, pages: 1 }).autoOrient()
        .flatten({ background: '#fff' }).resize({ width: maxRasterSize, height: maxRasterSize, fit: 'inside', withoutEnlargement: true }).png();
      const pixels = await abortable(output.toBuffer(), working);
      const text = await ocr.recognize(pixels, working);
      return indexedPage('', text);
    },
  };
}

export async function openIndexDocument(bytes: Buffer, fileName: string, mime: string, signal: AbortSignal): Promise<ExtractedDocument> {
  if (!bytes.length || bytes.length > documentMaxBytes) throw new DocumentIndexInputError('extraction_limit');
  signal.throwIfAborted();
  const extension = fileName.toLowerCase().split('.').at(-1);
  try {
    if (mime === 'application/pdf' || extension === 'pdf') {
      if (!bytes.subarray(0, 1024).includes('%PDF-')) throw new DocumentIndexInputError('invalid_format');
      return await openPdf(bytes, signal);
    }
    if (mime.startsWith('image/') || ['jpg', 'jpeg', 'png', 'webp'].includes(extension || '')) {
      const actual = imageKind(bytes);
      if (!actual || (mime.startsWith('image/') && mime !== 'image/' + actual)) throw new DocumentIndexInputError('invalid_format');
      return await openImage(bytes, actual);
    }
    let format: Format;
    let result: Awaited<ReturnType<typeof readDocx>>;
    switch (extension) {
      case 'docx': format = 'docx'; result = await readDocx(bytes, signal); break;
      case 'xlsx': format = 'xlsx'; result = await readXlsx(bytes, signal); break;
      case 'xml': format = 'fatturapa'; result = readFatturaPa(bytes); break;
      case 'csv':
      case 'txt': format = extension; result = readPlainText(bytes); break;
      default: throw new DocumentIndexInputError('unsupported_format');
    }
    return { format, pageCount: result.sections.length, metadata: result.metadata, limited: result.limited, structured: result.structured,
      async readPage(number, working) { working.throwIfAborted(); return indexedPage(result.sections[number - 1] ?? ''); },
      async close() {} };
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof DocumentIndexInputError) throw error;
    if (extension !== 'pdf' && mime !== 'application/pdf') throw new DocumentIndexInputError('invalid_format');
    // Keep engine and deployment failures retryable. Corrupt PDFs are classified by PDF.js above.
    throw error;
  }
}

export function indexingWorkCount(document: ExtractedDocument) {
  return Math.min(indexPageCountLimit, document.pageCount);
}

export function summarizeIndexedDocument(document: ExtractedDocument, fileName: string, sample: string) {
  const { kind: legacyKind, fields: { text: _transcript, ...fields } } = parseDocumentText(sample, fileName);
  const upper = sample.slice(0, 4000);
  const kind = document.format === 'fatturapa' ? 'invoice' :
    legacyKind !== 'other' ? legacyKind :
      /\b(?:DDT|D\.D\.T\.|documento di trasporto)\b/i.test(upper) ? 'ddt' :
        /\b(?:ordine\s+(?:di\s+acquisto|cliente|fornitore)|purchase order)\b/i.test(upper) ? 'order' : 'other';
  const invoice = document.structured?.invoices[0];
  const title = document.metadata.title || fields.title;
  return { format: document.format, kind,
    fields: invoice ? { ...fields, title, issuer: cleanIndexText(invoice.issuer, 250), recipient: cleanIndexText(invoice.recipient, 250),
      number: cleanIndexText(invoice.number, 100), date: cleanIndexText(invoice.date, 50),
      total: cleanIndexText(invoice.total, 60), currency: cleanIndexText(invoice.currency, 3) }
      : { ...fields, title },
    metadata: document.metadata, structured: document.structured };
}
