import assert from 'node:assert/strict';
import test from 'node:test';
import { Buffer } from 'node:buffer';
import { deflateSync } from 'node:zlib';
import { createCanvas } from '@napi-rs/canvas';
import { downloadZip } from 'client-zip';
import sharp from 'sharp';
import { openIndexDocument, summarizeIndexedDocument } from '../lib/document-index-extraction.ts';
import { cleanIndexText, DocumentIndexInputError } from '../lib/document-index-formats.ts';

const signal = () => AbortSignal.timeout(35_000);
const zip = async contents => Buffer.from(await downloadZip(Object.entries({
  '[Content_Types].xml': '<Types/>', ...contents,
}).map(([name, input]) => ({ name, input }))).arrayBuffer());

function makePdf(pageStreams, image) {
  const count = pageStreams.length;
  const imageId = 4 + count * 2;
  const ids = pageStreams.map((_, i) => 4 + i * 2);
  const documents = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [ ' + ids.map(id => id + ' 0 R').join(' ') + ' ] /Count ' + count + ' >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  for (const [i, stream] of pageStreams.entries()) {
    const images = image ? '/XObject << /S ' + imageId + ' 0 R >>' : '';
    documents.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 640 810] /Resources << /Font << /F 3 0 R >> ' +
      images + ' >> /Contents ' + (ids[i] + 1) + ' 0 R >>');
    documents.push('<< /Length ' + Buffer.byteLength(stream) + ' >>\nstream\n' + stream + '\nendstream');
  }
  if (image) documents.push(Buffer.concat([
    Buffer.from('<< /Type /XObject /Subtype /Image /ColorSpace /DeviceRGB /BitsPerComponent 8 /Width ' + image.width +
      ' /Height ' + image.height + ' /Filter /FlateDecode /Length ' + image.bytes.length + ' >>\nstream\n'),
    image.bytes, Buffer.from('\nendstream'),
  ]));
  const infoId = documents.length + 1;
  documents.push('<< /Title (Fascicolo sintetico) /Author (Autore di prova) /Subject (Collaudo locale) >>');
  let file = Buffer.from('%PDF-1.4\n');
  const offsets = [0];
  for (const [i, body] of documents.entries()) {
    offsets.push(file.length);
    file = Buffer.concat([file, Buffer.from((i + 1) + ' 0 obj\n'), Buffer.from(body), Buffer.from('\nendobj\n')]);
  }
  return Buffer.concat([file, Buffer.from('xref\n0 ' + offsets.length + '\n0000000000 65535 f \n' +
    offsets.slice(1).map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('') +
    'trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R /Info ' + infoId + ' 0 R >>\nstartxref\n' + file.length + '\n%%EOF')]);
}

function sampleCanvas() {
  const canvas = createCanvas(700, 200);
  const graphics = canvas.getContext('2d');
  graphics.fillStyle = '#fff';
  graphics.fillRect(0, 0, canvas.width, canvas.height);
  graphics.fillStyle = '#000';
  graphics.font = '56px sans-serif';
  graphics.fillText('PONTEGGIO BIANCO', 24, 110);
  return canvas;
}

test('PDF nativo multipagina preserva testo per pagina e proprietà del documento', async () => {
  const bytes = makePdf([
    'BT /F 18 Tf 50 700 Td (Prima pagina fattura sintetica) Tj ET',
    'BT /F 18 Tf 50 700 Td (Seconda pagina totale documento euro) Tj ET',
  ]);
  const input = await openIndexDocument(bytes, 'dati.pdf', 'application/pdf', signal());
  try {
    assert.equal(input.pageCount, 2);
    assert.equal(input.metadata.author, 'Autore di prova');
    assert.deepEqual(await input.readPage(1, signal()), { nativeText: 'Prima pagina fattura sintetica', ocrText: '', truncated: false });
    assert.match((await input.readPage(2, signal())).nativeText, /Seconda pagina/);
  } finally { await input.close(); }
});

test('JPEG, PNG e WebP possono passare al riconoscimento OCR locale', async () => {
  const canvas = sampleCanvas();
  for (const [ext, mime] of [['png', 'image/png'], ['jpeg', 'image/jpeg'], ['webp', 'image/webp']]) {
    const image = await openIndexDocument(await canvas.encode(ext), 'sintetico.' + ext, mime, signal());
    try {
      assert.equal(image.metadata.width, 700);
      const page = await image.readPage(1, signal());
      assert.equal(page.nativeText, '');
      assert.match(page.ocrText, /PONTEGGIO BIANCO/i);
    } finally { await image.close(); }
  }
});

test('i metadati delle immagini conservano autore e descrizione disponibili', async () => {
  const png = await sampleCanvas().encode('png');
  const jpeg = await sharp(png).withExif({ IFD0: { Artist: 'Ufficio Prova', ImageDescription: 'Scansione sintetica' } }).jpeg().toBuffer();
  const file = await openIndexDocument(jpeg, 'esempio.jpg', 'image/jpeg', signal());
  assert.equal(file.metadata.author, 'Ufficio Prova');
  assert.equal(file.metadata.description, 'Scansione sintetica');
  await file.close();
});

test('PDF misto conserva separatamente testo nativo e riconoscimento della scansione', async () => {
  const canvas = sampleCanvas();
  const color = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
  const rgb = Buffer.alloc(canvas.width * canvas.height * 3);
  for (let i = 0, offset = 0; i < color.length; i += 4, offset += 3) {
    rgb[offset] = color[i];
    rgb[offset + 1] = color[i + 1];
    rgb[offset + 2] = color[i + 2];
  }
  const bytes = makePdf([
    'BT /F 18 Tf 50 700 Td (Didascalia nativa dal registro sintetico) Tj ET',
    'BT /F 18 Tf 50 700 Td (Titolo nativo del cantiere dimostrativo) Tj ET q 590 0 0 168.57 30 380 cm /S Do Q',
    'q 590 0 0 168.57 30 380 cm /S Do Q',
  ], { width: canvas.width, height: canvas.height, bytes: deflateSync(rgb) });
  const doc = await openIndexDocument(bytes, 'misto.pdf', 'application/pdf', signal());
  try {
    assert.equal((await doc.readPage(1, signal())).ocrText, '');
    const mixed = await doc.readPage(2, signal());
    assert.match(mixed.nativeText, /Titolo nativo/);
    assert.match(mixed.ocrText, /PONTEGGIO BIANCO/i);
    const scanned = await doc.readPage(3, signal());
    assert.equal(scanned.nativeText, '');
    assert.match(scanned.ocrText, /PONTEGGIO BIANCO/i);
  } finally { await doc.close(); }
});

test('DOCX estrae testo, tabelle e metadati senza modificare il file', async () => {
  const bytes = await zip({
    'docProps/core.xml': '<cp:coreProperties><dc:title>Registro prova</dc:title><dc:creator>Ufficio Prova</dc:creator><cp:keywords>alfa;beta</cp:keywords></cp:coreProperties>',
    'word/document.xml': '<w:document><w:body><w:p><w:r><w:t>Documento sintetico</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Riga tabella</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>',
  });
  const file = await openIndexDocument(bytes, 'sintetico.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', signal());
  assert.equal(file.metadata.title, 'Registro prova');
  assert.equal(file.metadata.author, 'Ufficio Prova');
  assert.deepEqual(file.metadata.keywords, ['alfa', 'beta']);
  assert.match((await file.readPage(1, signal())).nativeText, /Documento sintetico\s+Riga tabella/);
  await file.close();
});

test('XLSX risolve fogli e stringhe condivise e legge i risultati delle celle', async () => {
  const bytes = await zip({
    'xl/workbook.xml': '<workbook><sheets><sheet name="Riepilogo" r:id="rId3"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId3" Target="worksheets/sheet7.xml" Type="https://example.invalid/worksheet"/></Relationships>',
    'xl/sharedStrings.xml': '<sst><si><t>Pannello dimostrativo</t></si></sst>',
    'xl/worksheets/sheet7.xml': '<worksheet><sheetData><row><c t="s"><v>0</v></c><c><f>6*7</f><v>42</v></c></row></sheetData></worksheet>',
  });
  const file = await openIndexDocument(bytes, 'costi.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', signal());
  assert.match((await file.readPage(1, signal())).nativeText, /Riepilogo\s+Pannello dimostrativo\s+42/);
  await file.close();
});

test('XLSX ripetitivo segnala un estratto parziale dopo il limite di indicizzazione', async () => {
  const bytes = await zip({
    'xl/workbook.xml': '<workbook><sheets><sheet name="Riepilogo" r:id="rId3"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId3" Target="worksheets/sheet7.xml" Type="https://example.invalid/worksheet"/></Relationships>',
    'xl/sharedStrings.xml': '<sst><si><t>' + 'Elenco sintetico. '.repeat(1300) + '</t></si></sst>',
    'xl/worksheets/sheet7.xml': '<worksheet><sheetData>' + '<row><c t="s"><v>0</v></c></row>'.repeat(280) + '</sheetData></worksheet>',
  });
  const file = await openIndexDocument(bytes, 'registro.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', signal());
  assert.equal(file.limited, true);
  assert.ok(file.pageCount > 1 && file.pageCount < 300);
  assert.match((await file.readPage(1, signal())).nativeText, /Riepilogo/);
  await file.close();
});

test('FatturaPA estrae anagrafica, causale, righe e riepilogo IVA', async () => {
  const header = '<FatturaElettronicaHeader><CedentePrestatore><DatiAnagrafici><Anagrafica><Denominazione>Impresa Test</Denominazione></Anagrafica></DatiAnagrafici></CedentePrestatore></FatturaElettronicaHeader>';
  const main = '<DatiGenerali><DatiGeneraliDocumento><TipoDocumento>TD01</TipoDocumento><Numero>T-101</Numero><Data>2026-12-01</Data><Divisa>EUR</Divisa><ImportoTotaleDocumento>122.00</ImportoTotaleDocumento><Causale>Montaggio sintetico</Causale></DatiGeneraliDocumento></DatiGenerali>';
  const goods = '<DatiBeniServizi><DettaglioLinee><NumeroLinea>1</NumeroLinea><Descrizione>Riga prova</Descrizione><Quantita>2.00</Quantita><PrezzoUnitario>50.00</PrezzoUnitario><PrezzoTotale>100.00</PrezzoTotale><AliquotaIVA>22.00</AliquotaIVA></DettaglioLinee><DatiRiepilogo><AliquotaIVA>22.00</AliquotaIVA><ImponibileImporto>100.00</ImponibileImporto><Imposta>22.00</Imposta></DatiRiepilogo></DatiBeniServizi>';
  const xml = '<FatturaElettronica>' + header + '<FatturaElettronicaBody>' + main + goods + '</FatturaElettronicaBody></FatturaElettronica>';
  const file = await openIndexDocument(Buffer.from(xml), 'prova.xml', 'application/xml', signal());
  const raw = await file.readPage(1, signal());
  const result = summarizeIndexedDocument(file, 'prova.xml', raw.nativeText);
  assert.equal(result.kind, 'invoice');
  assert.equal(result.fields.number, 'T-101');
  assert.equal(result.fields.issuer, 'Impresa Test');
  assert.equal(result.structured.invoices[0].lines[0].quantity, '2.00');
  assert.equal(result.structured.invoices[0].vat[0].tax, '22.00');
  assert.match(raw.nativeText, /Montaggio sintetico/);
  await file.close();
});

test('CSV e TXT conservano sezioni successive e testo Unicode', async () => {
  const source = 'codice;descrizione\n' + '1;caffè\n'.repeat(4800) + '2;quantità';
  const file = await openIndexDocument(Buffer.from(source), 'estratto.csv', 'text/csv', signal());
  assert.ok(file.pageCount >= 2);
  assert.match((await file.readPage(file.pageCount, signal())).nativeText, /quantità/);
  const txt = Buffer.concat([Buffer.from([255, 254]), Buffer.from('Cantiere sintetico', 'utf16le')]);
  const plain = await openIndexDocument(txt, 'estratto.txt', 'text/plain', signal());
  assert.match((await plain.readPage(1, signal())).nativeText, /sintetico/);
  assert.equal(cleanIndexText('uno\u0000due'), 'unodue');
  await file.close();
  await plain.close();
});

test('XML con DTD, contenuto danneggiato e formati sconosciuti hanno un esito controllato', async () => {
  await assert.rejects(() => openIndexDocument(Buffer.from('<!DOCTYPE FatturaElettronica><FatturaElettronica/>'), 'invalido.xml',
    'application/xml', signal()), { code: 'invalid_format' });
  await assert.rejects(() => openIndexDocument(Buffer.from('non è un PDF'), 'invalido.pdf', 'application/pdf', signal()),
    error => error instanceof DocumentIndexInputError && error.code === 'invalid_format');
  await assert.rejects(() => openIndexDocument(Buffer.from('originale'), 'conto.bin', 'application/octet-stream', signal()),
    { code: 'unsupported_format' });
});
