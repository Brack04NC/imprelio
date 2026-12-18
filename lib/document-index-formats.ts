import { posix } from 'node:path';
import { SaxesParser } from 'saxes';
import yauzl, { type Entry, type ZipFile } from 'yauzl';

export const indexPageTextLimit = 24_000;
export const indexPageCountLimit = 1000;

type InputError = 'unsupported_format' | 'encrypted' | 'invalid_format' | 'extraction_limit';
export class DocumentIndexInputError extends Error {
  readonly code: InputError;

  constructor(code: InputError) {
    super(code);
    this.code = code;
  }
}

export function cleanIndexText(value: unknown, length = indexPageTextLimit) {
  return typeof value === 'string'
    ? value.replace(/[\u0000-\u0008\u000b-\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '')
      .replace(/\r\n?/g, '\n').normalize('NFC').trim().slice(0, length).replace(/[\ud800-\udbff]$/, '')
    : '';
}

export function metadataKeywords(value: unknown) {
  return cleanIndexText(value, 500).split(/[,;\n]+/).map(entry => cleanIndexText(entry, 50)).filter(Boolean).slice(0, 20);
}

export type IndexMetadata = {
  title?: string;
  author?: string;
  description?: string;
  keywords?: string[];
  createdAt?: string;
  modifiedAt?: string;
  width?: number;
  height?: number;
  orientation?: number;
};

export type InvoiceLine = {
  number: string; description: string; quantity: string; unit: string; unitPrice: string; total: string; vatRate: string;
};
type Vat = { rate: string; taxable: string; tax: string; nature: string };
export type InvoiceFields = {
  documentType: string; date: string; number: string; total: string; currency: string;
  issuer: string; recipient: string; cause: string[]; lines: InvoiceLine[]; vat: Vat[];
};
type DocumentSections = {
  sections: string[];
  metadata: IndexMetadata;
  limited?: boolean;
  structured?: { invoices: InvoiceFields[]; partial: boolean };
};

type XmlHandlers = {
  open?: (path: readonly string[], attributes: Record<string, string>) => void;
  text?: (path: readonly string[], value: string) => void;
  close?: (path: readonly string[]) => void;
};

function decode(bytes: Uint8Array) {
  const format = bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le'
    : bytes[0] === 254 && bytes[1] === 255 ? 'utf-16be' : 'utf-8';
  const text = new TextDecoder(format, { fatal: true }).decode(bytes);
  if (text.includes('\0')) throw new DocumentIndexInputError('invalid_format');
  return text;
}

function readXml(xml: string, handler: XmlHandlers) {
  const parser = new SaxesParser({ xmlns: false });
  const path: string[] = [];
  let nodes = 0;
  parser.on('doctype', () => { throw new DocumentIndexInputError('invalid_format'); });
  parser.on('opentag', ({ name, attributes }) => {
    path.push(name.split(':').at(-1)!);
    if (++nodes > 500_000 || path.length > 80) throw new DocumentIndexInputError('extraction_limit');
    handler.open?.(path, attributes);
  });
  const text = (value: string) => handler.text?.(path, value);
  parser.on('text', text);
  parser.on('cdata', text);
  parser.on('closetag', () => {
    handler.close?.(path);
    path.pop();
  });
  parser.write(xml).close();
}

export function readPhotoXmp(source: string | undefined): IndexMetadata {
  if (!source || source.length > 128_000) return {};
  const fields: IndexMetadata = {};
  const subjects: string[] = [];
  let subject = '';
  try {
    readXml(source, {
      open(path) { if (path.at(-1) === 'li') subject = ''; },
      text(path, value) {
        if (path.includes('subject')) subject = cleanIndexText(subject + value, 50);
        if (path.includes('title') && !fields.title) fields.title = cleanIndexText(value, 250);
        if (path.includes('creator') && !fields.author) fields.author = cleanIndexText(value, 250);
        if (path.includes('description') && !fields.description) fields.description = cleanIndexText(value, 1000);
        if (path.at(-1) === 'CreateDate') fields.createdAt = cleanIndexText(value, 100);
        if (path.at(-1) === 'ModifyDate') fields.modifiedAt = cleanIndexText(value, 100);
      },
      close(path) {
        if (path.at(-1) === 'li' && path.includes('subject') && subject && subjects.length < 20) subjects.push(subject);
      },
    });
  } catch { return {}; }
  if (subjects.length) fields.keywords = subjects;
  return fields;
}

export function readPhotoExif(bytes: Buffer | undefined): IndexMetadata {
  if (!bytes) return {};
  const start = bytes.subarray(0, 6).equals(Buffer.from('Exif\0\0')) ? 6 : 0;
  const tiff = bytes.subarray(start);
  if (tiff.byteLength < 8) return {};
  const order = tiff.toString('ascii', 0, 2);
  if (order !== 'II' && order !== 'MM') return {};
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  const little = order === 'II';
  const u16 = (offset: number) => view.getUint16(offset, little);
  const u32 = (offset: number) => view.getUint32(offset, little);
  if (u16(2) !== 42) return {};
  const fields: IndexMetadata = {};
  let details: number | undefined;
  function readDirectory(offset: number, root: boolean) {
    if (offset > tiff.byteLength - 2) return;
    const count = u16(offset);
    if (count > 1024 || offset + 2 + count * 12 > tiff.byteLength) return;
    for (let i = 0; i < count; i++) {
      const entry = offset + 2 + i * 12;
      const tag = u16(entry);
      const kind = u16(entry + 2);
      const length = u32(entry + 4);
      if (root && tag === 0x8769 && kind === 4 && length === 1) details = u32(entry + 8);
      if (kind !== 2 || length < 1 || length > 1024) continue;
      const pointer = length <= 4 ? entry + 8 : u32(entry + 8);
      if (pointer + length > tiff.byteLength) continue;
      const value = cleanIndexText(tiff.toString('utf8', pointer, pointer + length), 250);
      if (root && tag === 0x010e) fields.description = value;
      if (root && tag === 0x013b) fields.author = value;
      if (root && tag === 0x0132) fields.modifiedAt = value;
      if (!root && tag === 0x9003) fields.createdAt = value;
    }
  }
  readDirectory(u32(4), true);
  if (details) readDirectory(details, false);
  return fields;
}

function splitIntoSections(text: string) {
  // Avoid splitting surrogate pairs. Keep a little context when a row is longer than a section.
  const sections: string[] = [];
  for (let first = 0; first < text.length;) {
    let end = first + indexPageTextLimit;
    if (end < text.length) {
      const newline = text.lastIndexOf('\n', end);
      if (newline > first + indexPageTextLimit / 2) end = newline + 1;
    }
    const section = text.slice(first, end);
    if (/[\ud800-\udbff]$/.test(section)) end--;
    sections.push(cleanIndexText(text.slice(first, end)));
    first = end;
  }
  return sections.length ? sections : [''];
}

function officeCoreMetadata(xml: string | null): IndexMetadata {
  if (!xml) return {};
  const values: Record<string, string> = {};
  const fields = new Set(['title', 'creator', 'description', 'subject', 'keywords', 'created', 'modified']);
  readXml(xml, {
    text(path, value) {
      const key = path[1];
      if (path[0] === 'coreProperties' && path.length === 2 && fields.has(key)) {
        values[key] = cleanIndexText((values[key] ?? '') + value, 1000);
      }
    },
  });
  return { title: values.title, author: values.creator, description: values.description || values.subject,
    keywords: metadataKeywords(values.keywords), createdAt: values.created, modifiedAt: values.modified };
}

const maxZipEntries = 3000;
const maxOfficeXmlBytes = 16 * 1024 * 1024;
const maxOfficeTotalBytes = 32 * 1024 * 1024;
const maxWorkbookIndexChars = 6_000_000;
const encryptedOfficeSignature = Buffer.from('d0cf11e0a1b11ae1', 'hex');

async function zipDirectory(bytes: Buffer): Promise<{ zip: ZipFile; entries: Map<string, Entry> }> {
  if (bytes.subarray(0, 8).equals(encryptedOfficeSignature)) throw new DocumentIndexInputError('encrypted');
  const zip = await new Promise<ZipFile>((resolve, reject) => {
    yauzl.fromBuffer(bytes, { autoClose: false, lazyEntries: true, validateEntrySizes: true, strictFileNames: true },
      (error, file) => error ? reject(error) : resolve(file));
  });
  if (zip.entryCount > maxZipEntries) {
    zip.close();
    throw new DocumentIndexInputError('extraction_limit');
  }
  return new Promise((resolve, reject) => {
    const entries = new Map<string, Entry>();
    zip.on('error', reject);
    zip.on('entry', (entry: Entry) => {
      if (entries.has(entry.fileName)) { zip.close(); reject(new DocumentIndexInputError('invalid_format')); return; }
      entries.set(entry.fileName, entry);
      zip.readEntry();
    });
    zip.once('end', () => resolve({ zip, entries }));
    zip.readEntry();
  });
}

async function readOfficeParts<T>(bytes: Buffer, signal: AbortSignal, read: (xmlPart: (name: string) => Promise<string | null>,
  paths: ReadonlyMap<string, Entry>) => Promise<T>) {
  const { zip, entries } = await zipDirectory(bytes);
  let total = 0;
  async function xmlPart(name: string) {
    signal.throwIfAborted();
    const entry = entries.get(name);
    if (!entry) return null;
    if (entry.isEncrypted()) throw new DocumentIndexInputError('encrypted');
    total += entry.uncompressedSize;
    if (entry.uncompressedSize > maxOfficeXmlBytes || total > maxOfficeTotalBytes) {
      throw new DocumentIndexInputError('extraction_limit');
    }
    const stream = await new Promise<import('node:stream').Readable>((resolve, reject) => {
      zip.openReadStream(entry, (error, source) => error ? reject(error) : resolve(source));
    });
    const chunks: Buffer[] = [];
    let actual = 0;
    const stop = () => stream.destroy();
    signal.addEventListener('abort', stop, { once: true });
    try {
      for await (const chunk of stream) {
        signal.throwIfAborted();
        actual += chunk.length;
        if (actual > entry.uncompressedSize || actual > maxOfficeXmlBytes) throw new DocumentIndexInputError('extraction_limit');
        chunks.push(chunk);
      }
      signal.throwIfAborted();
      return decode(Buffer.concat(chunks));
    } finally { signal.removeEventListener('abort', stop); }
  }
  try {
    if (!entries.has('[Content_Types].xml')) throw new DocumentIndexInputError('invalid_format');
    return await read(xmlPart, entries);
  } finally { zip.close(); }
}

export function readDocx(bytes: Buffer, signal: AbortSignal): Promise<DocumentSections> {
  return readOfficeParts(bytes, signal, async (part, paths) => {
    const metadata = officeCoreMetadata(await part('docProps/core.xml'));
    const xml = await part('word/document.xml');
    if (!xml) throw new DocumentIndexInputError('invalid_format');
    function readBody(source: string) {
      const segments: string[] = [];
      readXml(source, {
        open(path) {
          const tag = path.at(-1);
          if (tag === 'tab') segments.push('\t');
          if (tag === 'br') segments.push('\n');
        },
        text(path, text) { if (path.at(-1) === 't') segments.push(text); },
        close(path) {
          const tag = path.at(-1);
          if (tag === 'p' || tag === 'tr') segments.push('\n');
          if (tag === 'tc') segments.push('\t');
        },
      });
      return segments.join('');
    }
    const text = [readBody(xml)];
    for (const name of paths.keys()) {
      if (!/^word\/(?:header|footer)\d+\.xml$/.test(name)) continue;
      text.push(readBody((await part(name))!));
    }
    return { metadata, sections: splitIntoSections(text.join('\n\n')) };
  });
}

export function readXlsx(bytes: Buffer, signal: AbortSignal): Promise<DocumentSections> {
  return readOfficeParts(bytes, signal, async part => {
    const metadata = officeCoreMetadata(await part('docProps/core.xml'));
    const workbook = await part('xl/workbook.xml');
    const relationshipsXml = await part('xl/_rels/workbook.xml.rels');
    if (!workbook || !relationshipsXml) throw new DocumentIndexInputError('invalid_format');
    const relations = new Map<string, string>();
    readXml(relationshipsXml, { open(path, a) {
      if (path.at(-1) !== 'Relationship' || a.TargetMode === 'External' || !a.Type?.endsWith('/worksheet') || !a.Target) return;
      const name = a.Target.startsWith('/') ? posix.normalize(a.Target).slice(1) : posix.normalize(posix.join('xl', a.Target));
      if (name.startsWith('xl/worksheets/')) relations.set(a.Id, name);
    } });
    const sheets: { name: string; key: string }[] = [];
    readXml(workbook, { open(path, a) {
      if (path.at(-1) === 'sheet' && a.state !== 'hidden' && a.state !== 'veryHidden') {
        const relationshipId = Object.entries(a).find(([key]) => key.endsWith(':id'))?.[1];
        const key = relationshipId ? relations.get(relationshipId) : undefined;
        if (key) sheets.push({ name: cleanIndexText(a.name, 250), key });
      }
    } });
    const shared: string[] = [];
    const stringTable = await part('xl/sharedStrings.xml');
    if (stringTable) {
      let value = '';
      readXml(stringTable, {
        open(path) { if (path.at(-1) === 'si') value = ''; },
        text(path, text) { if (path.at(-1) === 't' && path.includes('si')) value += text; },
        close(path) { if (path.at(-1) === 'si') shared.push(cleanIndexText(value)); },
      });
    }
    const sections: string[] = [];
    let remaining = maxWorkbookIndexChars;
    let limited = false;
    for (const sheet of sheets) {
      if (remaining === 0) { limited = true; break; }
      const xml = await part(sheet.key);
      if (!xml) throw new DocumentIndexInputError('invalid_format');
      const cells: string[] = [];
      function append(text: string) {
        if (text.length > remaining) limited = true;
        if (remaining === 0) return;
        cells.push(text.slice(0, remaining).replace(/[\ud800-\udbff]$/, ''));
        remaining -= Math.min(remaining, text.length);
      }
      append(sheet.name + '\n');
      let value = '';
      let type = '';
      readXml(xml, {
        open(path, a) { if (path.at(-1) === 'c') { value = ''; type = a.t || ''; } },
        text(path, text) {
          const field = path.at(-1);
          if (path.includes('c') && (field === 'v' || (type === 'inlineStr' && field === 't'))) value += text;
        },
        close(path) {
          // Formulae are never evaluated and linked workbooks are never opened.
          if (path.at(-1) === 'c') append((type === 's' ? shared[Number(value)] ?? '' : cleanIndexText(value)) + '\t');
          if (path.at(-1) === 'row') append('\n');
        },
      });
      sections.push(...splitIntoSections(cells.join('')));
    }
    return { metadata, limited, sections: sections.length ? sections : [''] };
  });
}

export function readFatturaPa(bytes: Buffer): DocumentSections {
  const lineKeys = { NumeroLinea: 'number', Descrizione: 'description', Quantita: 'quantity', UnitaMisura: 'unit',
    PrezzoUnitario: 'unitPrice', PrezzoTotale: 'total', AliquotaIVA: 'vatRate' } as const;
  const vatKeys = { AliquotaIVA: 'rate', ImponibileImporto: 'taxable', Imposta: 'tax', Natura: 'nature' } as const;
  const invoiceKeys = { TipoDocumento: 'documentType', Data: 'date', Numero: 'number',
    ImportoTotaleDocumento: 'total', Divisa: 'currency' } as const;
  const invoices: InvoiceFields[] = [];
  const parties = { issuer: { name: '', first: '', last: '' }, recipient: { name: '', first: '', last: '' } };
  let valid = false;
  let invoice: InvoiceFields | undefined;
  let line: InvoiceLine | undefined;
  let vat: Vat | undefined;
  let value = '';
  readXml(decode(bytes), {
    open(path) {
      value = '';
      const tag = path.at(-1);
      if (path.length === 1) valid = tag === 'FatturaElettronica';
      if (tag === 'FatturaElettronicaBody') {
        invoice = { documentType: '', date: '', number: '', total: '', currency: '', issuer: '', recipient: '',
          cause: [], lines: [], vat: [] };
        invoices.push(invoice);
      }
      if (tag === 'DettaglioLinee') line = { number: '', description: '', quantity: '', unit: '', unitPrice: '', total: '', vatRate: '' };
      if (tag === 'DatiRiepilogo') vat = { rate: '', taxable: '', tax: '', nature: '' };
    },
    text(_path, text) { value = (value + text).slice(0, 4000); },
    close(path) {
      const tag = path.at(-1) || '';
      const parent = path.at(-2);
      const content = cleanIndexText(value, 4000);
      if (parent === 'Anagrafica') {
        const party = path.includes('CedentePrestatore') ? parties.issuer : path.includes('CessionarioCommittente') ? parties.recipient : null;
        if (party && tag === 'Denominazione') party.name = content;
        if (party && tag === 'Nome') party.first = content;
        if (party && tag === 'Cognome') party.last = content;
      }
      if (parent === 'DatiGeneraliDocumento' && invoice) {
        const key = Object.hasOwn(invoiceKeys, tag) && invoiceKeys[tag as keyof typeof invoiceKeys];
        if (key) invoice[key] = content;
        if (tag === 'Causale' && invoice.cause.length < 20) invoice.cause.push(content);
      }
      if (parent === 'DettaglioLinee' && line && Object.hasOwn(lineKeys, tag)) line[lineKeys[tag as keyof typeof lineKeys]] = content;
      if (parent === 'DatiRiepilogo' && vat && Object.hasOwn(vatKeys, tag)) vat[vatKeys[tag as keyof typeof vatKeys]] = content;
      if (tag === 'DettaglioLinee' && line && invoice) {
        invoice.lines.push(line);
        line = undefined;
      }
      if (tag === 'DatiRiepilogo' && vat && invoice) {
        invoice.vat.push(vat);
        vat = undefined;
      }
      value = '';
    },
  });
  if (!valid || !invoices.length) throw new DocumentIndexInputError('unsupported_format');
  const sections = invoices.flatMap(item => {
    for (const key of ['issuer', 'recipient'] as const) {
      const { name, first, last } = parties[key];
      item[key] = name || [first, last].filter(Boolean).join(' ');
    }
    return splitIntoSections([
      'Fattura ' + item.number,
      'Data: ' + item.date,
      'Emittente: ' + item.issuer,
      'Destinatario: ' + item.recipient,
      'Totale documento: ' + [item.total, item.currency].join(' '),
      ...item.cause,
      ...item.lines.map(entry => Object.values(entry).filter(Boolean).join(' | ')),
    ].join('\n'));
  });
  const metadata = { title: cleanIndexText('Fattura ' + invoices[0].number, 250),
    description: cleanIndexText(invoices[0].cause.join('\n'), 1000) };
  // Keep the summary within the RPC budget. The indexed sections retain the full line descriptions.
  const maximumStructuredBytes = 192_000;
  const summary: InvoiceFields[] = [];
  let total = 0;
  let partial = invoices.length > 20;
  for (const invoice of invoices.slice(0, 20)) {
    const item = { ...invoice, lines: [] as InvoiceLine[], vat: [] as Vat[] };
    const fixed = Buffer.byteLength(JSON.stringify(item));
    if (total + fixed > maximumStructuredBytes) { partial = true; break; }
    summary.push(item);
    total += fixed;
    for (const [source, target] of [[invoice.lines, item.lines], [invoice.vat, item.vat]] as const) {
      for (const entry of source) {
        const size = Buffer.byteLength(JSON.stringify(entry)) + 1;
        if (total + size > maximumStructuredBytes) { partial = true; break; }
        if ('description' in entry) (target as InvoiceLine[]).push(entry);
        else (target as Vat[]).push(entry);
        total += size;
      }
    }
  }
  const structured = { invoices: summary, partial };
  return { metadata, sections, structured };
}

export function readPlainText(bytes: Buffer): DocumentSections {
  return { metadata: {}, sections: splitIntoSections(decode(bytes)) };
}
