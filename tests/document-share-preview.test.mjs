import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import { DocumentPreviewError, renderDocumentSharePreview } from '../lib/document-share-preview.ts';

const sourceMarker = 'IMPRELIO-ORIGINALE-INTERNO-TEST';
const watermark = 'Condiviso con Alice Rossi - Prova';

function makePdf(padding = 0) {
  const stream = color => {
    const drawing = `${color} rg\n0 0 480 320 re f\n`;
    return `<< /Length ${Buffer.byteLength(drawing)} >>\nstream\n${drawing}endstream`;
  };
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /Resources << >> /MediaBox [0 0 480 320] /Contents 4 0 R >>',
    stream('0.85 0.12 0.12'),
    '<< /Type /Page /Parent 2 0 R /Resources << >> /MediaBox [0 0 480 320] /Contents 6 0 R >>',
    stream('0.12 0.12 0.85'),
    `<< /Title (${sourceMarker}) >>`,
  ];
  if (padding) objects.push(`<< /Length ${padding} >>\nstream\n${'X'.repeat(padding)}\nendstream`);
  let source = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = Buffer.byteLength(source);
    source += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return `${String(offset).padStart(10, '0')} 00000 n \n`;
  });
  const xref = Buffer.byteLength(source);
  source += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.join('')}`;
  source += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 7 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(source));
}

async function readPreview(preview) {
  const jpeg = Buffer.from(preview.bytes);
  assert.deepEqual([...jpeg.subarray(0, 3)], [0xff, 0xd8, 0xff]);
  assert.equal(jpeg.includes(sourceMarker), false);
  const { data, info } = await sharp(jpeg).raw().toBuffer({ resolveWithObject: true });
  assert.equal(info.channels, 3);
  assert.ok(info.width > 0 && info.height > 0);
  return { data, info };
}

function averageRedMinusBlue(data) {
  let total = 0;
  for (let index = 0; index < data.length; index += 3) total += data[index] - data[index + 2];
  return total / (data.length / 3);
}

const previewError = status => error => error instanceof DocumentPreviewError && error.status === status;

test('L’anteprima PDF genera un JPEG distinto per pagina e applica la filigrana ai pixel', async () => {
  const original = { bytes: makePdf(), mime_type: 'application/pdf', watermark };
  const first = await renderDocumentSharePreview(original, 1);
  const second = await renderDocumentSharePreview(original, 2);
  assert.equal(first.pages, 2);
  assert.equal(second.pages, 2);
  const renderedFirst = await readPreview(first);
  const renderedSecond = await readPreview(second);
  assert.ok(averageRedMinusBlue(renderedFirst.data) > 80);
  assert.ok(averageRedMinusBlue(renderedSecond.data) < -80);

  const replacement = await renderDocumentSharePreview({ ...original, watermark: 'RISERVATO A UN ALTRO DESTINATARIO' }, 1);
  const renderedReplacement = await readPreview(replacement);
  assert.deepEqual(renderedReplacement.info, renderedFirst.info);
  let changed = 0;
  for (let index = 0; index < renderedFirst.data.length; index++) {
    if (Math.abs(renderedFirst.data[index] - renderedReplacement.data[index]) >= 5) changed++;
  }
  assert.ok(changed >= 60, 'La filigrana modifica effettivamente l’immagine mostrata');
  await assert.rejects(renderDocumentSharePreview(original, 3), previewError(404));
});

test('JPEG, PNG e WebP sono trasformati in immagini con filigrana senza consegnare gli originali', async () => {
  for (const format of ['jpeg', 'png', 'webp']) {
    const bytes = await sharp({ create: { width: 600, height: 420, channels: 3, background: '#ffffff' } })
      .withExif({ IFD0: { ImageDescription: sourceMarker } })
      .toFormat(format).toBuffer();
    assert.ok(bytes.includes(sourceMarker));
    const original = { bytes: new Uint8Array(bytes), mime_type: `image/${format}`, watermark };
    const preview = await renderDocumentSharePreview(original, 1);
    assert.equal(preview.pages, 1);
    assert.equal(Buffer.from(preview.bytes).equals(bytes), false);
    const { data } = await readPreview(preview);
    assert.ok(data.some(value => value < 220), 'La filigrana resta visibile sullo sfondo bianco');
    await assert.rejects(renderDocumentSharePreview(original, 2), previewError(404));
  }
});

test('Un originale illeggibile produce un errore di anteprima', async () => {
  for (const mime_type of ['application/pdf', 'image/png']) {
    const file = { bytes: new TextEncoder().encode('File di prova non valido'), mime_type, watermark };
    await assert.rejects(renderDocumentSharePreview(file, 1), previewError(422));
  }
});

test('Una nuova istanza legge solo le parti necessarie per renderizzare una pagina di un PDF grande', async t => {
  const pdf = makePdf(25 * 1024 * 1024 - 8000);
  let transferred = 0;
  const file = { size: pdf.length, mime_type: 'application/pdf', watermark, readRange: async (start, end) => {
    assert.ok(start >= 0 && end <= pdf.length);
    transferred += end - start;
    return pdf.subarray(start, end);
  } };
  const first = await renderDocumentSharePreview(file, 1, AbortSignal.timeout(30_000));
  const result = await readPreview(first);
  assert.ok(averageRedMinusBlue(result.data) > 80);
  t.diagnostic(`PDF ${pdf.length} byte, lettura a freddo ${transferred} byte`);
  assert.ok(transferred < 2 * 1024 * 1024, `Storage ha trasmesso ${transferred} byte`);
});

test('Un intervallo Storage non disponibile interrompe la resa del PDF', { timeout: 30_000 }, async () => {
  const pdf = makePdf(1024 * 1024);
  const file = { mime_type: 'application/pdf', watermark, size: pdf.length, readRange: async (start, end) => {
    if (start) throw new Error('Storage temporaneamente indisponibile');
    return pdf.subarray(start, end);
  } };
  await assert.rejects(renderDocumentSharePreview(file, 1), previewError(503));
});
