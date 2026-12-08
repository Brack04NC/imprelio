import { getDocument, GlobalWorkerOptions, OPS } from 'pdfjs-dist';
import { parseDocumentText } from './document-extraction-fields';
import { abortable, maxOcrPages, recognizePdfPage, withOcr, type Progress } from './document-ocr';
import { estimateHeaderText, estimateImportWarnings, estimatePlainText, readEstimatePages, type PdfPage } from './estimate-import';
import { estimateScanPage } from './estimate-ocr-layout';
import { estimatePdfMaxBytes } from './estimate-pdf-archive';
import { extractEstimateSite } from './estimate-site';

GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();

const imageOperations = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintInlineImageXObjectGroup,
  OPS.paintImageXObjectRepeat, OPS.paintImageMaskXObject, OPS.paintImageMaskXObjectGroup]);

export async function extractEstimate(file: File, onProgress: Progress, signal?: AbortSignal) {
  if (!/\.pdf$/i.test(file.name) || file.size > estimatePdfMaxBytes) throw new Error('Scegli un PDF di massimo 25 MB.');
  const data = new Uint8Array(await abortable(file.arrayBuffer(), signal));
  signal?.throwIfAborted();
  const task = getDocument({ data, useSystemFonts: true, stopAtErrors: true });
  try {
    const document = await abortable(task.promise, signal);
    if (document.numPages > 100) throw new Error('Il PDF deve avere al massimo 100 pagine.');
    const { pages, skipped } = await withOcr(onProgress, signal, async recognize => {
      const pages: PdfPage[] = [];
      const skipped: number[] = [];
      let scans = 0;
      for (let number = 1; number <= document.numPages; number++) {
        signal?.throwIfAborted();
        onProgress(`Lettura pagina ${number} di ${document.numPages}…`);
        const page = await abortable(document.getPage(number), signal);
        try {
          const content = await abortable(page.getTextContent(), signal);
          const nativePage = { number, items: content.items.flatMap(item => 'str' in item
            ? [{ text: item.str, x: item.transform[4], y: item.transform[5], width: item.width }] : []) };
          const nativeText = nativePage.items.map(item => item.text).join('').replace(/[^\p{L}\d]/gu, '');
          const scan = nativeText.length < 18 && await abortable(page.getOperatorList(), signal)
            .then(operators => operators.fnArray.some(code => imageOperations.has(code)))
            .catch(() => {
              signal?.throwIfAborted();
              return true;
            });
          if (!scan) {
            pages.push(nativePage);
            continue;
          }
          if (scans < maxOcrPages) {
            scans += 1;
            try {
              const { data: result, width, height } = await recognizePdfPage(page, recognize, true, signal);
              const recognized = estimateScanPage(number, result.blocks, width, height);
              if (recognized.items.length) {
                pages.push(recognized);
                continue;
              }
            } catch {
              signal?.throwIfAborted();
            }
          }
          skipped.push(number);
          pages.push({ ...nativePage, ocr: true });
        } finally {
          page.cleanup();
        }
      }
      return { pages, skipped };
    });
    const siteDetails = extractEstimateSite(estimateHeaderText(pages));
    const rows = readEstimatePages(pages);
    const scanned = pages.some(page => page.ocr);
    const extracted = parseDocumentText(estimatePlainText(pages), file.name);
    const documentExtraction = { ...extracted, kind: 'estimate' as const,
      status: scanned && extracted.status === 'extracted' ? 'review' as const : extracted.status };
    const importIssue = !rows.length
      ? (scanned ? 'La scansione non contiene una tabella che Imprelio riesce a riconoscere. Prova con un PDF con testo selezionabile o una scansione più nitida.'
        : pages.some(page => page.items.some(item => item.text.trim()))
        ? 'Non ho riconosciuto una tabella di computo in questo PDF.'
        : 'Il PDF non contiene testo riconoscibile.')
      : rows.length > 350 ? 'Il computo supera 350 voci. Dividilo in più PDF per importare le lavorazioni.' : '';
    const warnings = estimateImportWarnings(pages, rows);
    if (rows.some(row => row.ocr)) warnings.push('Confronta le voci lette con OCR con il PDF originale. Quantità e unità richiedono conferma prima di usare il listino.');
    if (skipped.length) warnings.push(`Pagine della scansione non lette con OCR: ${skipped.join(', ')}. Puoi importare fino a ${maxOcrPages} pagine scansionate per PDF.`);
    if (importIssue) {
      if (!scanned && !Object.values(siteDetails).some(Boolean)) throw new Error(importIssue);
      return { items: [], warnings, siteDetails, importIssue, documentExtraction };
    }
    return { items: rows, warnings, siteDetails, importIssue, documentExtraction };
  } finally {
    await task.destroy();
  }
}
