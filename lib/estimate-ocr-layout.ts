import type Tesseract from 'tesseract.js';
import type { PdfPage } from './estimate-import';

export function estimateScanPage(number: number, blocks: Tesseract.Page['blocks'], width: number, height: number): PdfPage {
  // The estimate parser expects coordinates in PDF points with the origin at the bottom left.
  const scale = 595 / width;
  const items = (blocks ?? []).flatMap(block => block.paragraphs.flatMap(paragraph =>
    paragraph.lines.flatMap(line => line.words.map(word => ({
      text: word.text,
      x: word.bbox.x0 * scale,
      y: (height - (word.bbox.y0 + word.bbox.y1) / 2) * scale,
      width: (word.bbox.x1 - word.bbox.x0) * scale,
    })))));
  return { number, items, ocr: true };
}
