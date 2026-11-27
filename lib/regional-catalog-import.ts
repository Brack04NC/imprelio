import { createHash } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { regionalCodeKey } from './regional-pricing.ts';

export const marcheWorkbookUrl = 'https://www.regione.marche.it/portals/0/ITE/PREZZARIO/2026/File%204.xlsx';
export const marcheCatalogSha256 = '148e55cf620f754047e461986918646bc91975563f8827cc6ebc7c19caabf9a4';
export const regionalCatalogFileMaxBytes = 3_500_000;
export const regionalCatalogMaxRows = 20_000;

export type RegionalCatalogImportRow = { source_row: number; code: string; description: string; unit: string; price_cents: number };

const csvHeader = ['codice', 'descrizione', 'unita', 'prezzo'];
const invalidText = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/;
const tariffCode = /^[A-Za-z0-9][A-Za-z0-9./_* -]{0,79}$/;
const maxXmlBytes = 35 * 1024 ** 2;
const zipHeader = 0x04034b50;

export function catalogSha256(bytes: Uint8Array) {
  return createHash('sha256').update(bytes).digest('hex');
}

function checkFileSize(bytes: Uint8Array) {
  if (bytes.byteLength === 0 || bytes.byteLength > regionalCatalogFileMaxBytes) throw new Error('Scegli un file da 1 byte a 3,5 MB.');
}

function validateRow(rows: RegionalCatalogImportRow[], seen: Set<string>, number: number, fields: string[], price: number) {
  const [code, description, unit] = fields;
  if (!tariffCode.test(code) || !description || description.length > 8000 || invalidText.test(description)
    || !unit || unit.length > 40 || invalidText.test(unit) || /[\r\n]/.test(unit)) {
    throw new Error(`Voce di catalogo non valida alla riga ${number}.`);
  }
  const key = regionalCodeKey(code);
  if (seen.has(key)) throw new Error(`Codice tariffa duplicato alla riga ${number}.`);
  if (rows.length >= regionalCatalogMaxRows) throw new Error('Il catalogo supera 20.000 voci.');
  seen.add(key);
  rows.push({ source_row: number, code, description, unit, price_cents: price });
}

function* csvRecords(text: string) {
  let cursor = 0;
  let number = 0;
  while (cursor < text.length) {
    number++;
    const fields: string[] = [];
    const invalid = () => new Error(`Formato CSV non valido alla riga ${number}.`);
    let separator: string;
    do {
      if (fields.length >= csvHeader.length) throw invalid();
      if (text[cursor] === '"') {
        const pieces: string[] = [];
        const opening = cursor++;
        while (true) {
          const quote = text.indexOf('"', cursor);
          if (quote < 0 || quote - opening > 16_010) throw invalid();
          pieces.push(text.slice(cursor, quote));
          cursor = quote + 1;
          if (text[cursor] !== '"') break;
          pieces.push('"');
          cursor++;
        }
        fields.push(pieces.join(''));
      } else {
        const start = cursor;
        while (cursor < text.length && !';\r\n'.includes(text[cursor])) {
          if (text[cursor] === '"') throw invalid();
          cursor++;
        }
        fields.push(text.slice(start, cursor));
      }
      separator = text[cursor] ?? '';
      if (separator && !';\r\n'.includes(separator)) throw invalid();
      cursor += separator === '\r' && text[cursor + 1] === '\n' ? 2 : 1;
    } while (separator === ';');
    yield { number, fields: fields.map(field => field.trim()) };
  }
}

export function parseRegionalCatalogCsv(bytes: Uint8Array): RegionalCatalogImportRow[] {
  checkFileSize(bytes);
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw new Error('Salva il catalogo come CSV con codifica UTF-8.'); }

  const rows: RegionalCatalogImportRow[] = [];
  const seen = new Set<string>();
  for (const { number, fields } of csvRecords(text)) {
    if (number === 1) {
      const names = fields.map(field => field.toLowerCase().replace('unità', 'unita'));
      if (names.length !== csvHeader.length || !csvHeader.every((name, index) => name === names[index])) {
        throw new Error('Intestazione CSV richiesta “codice;descrizione;unita;prezzo”.');
      }
      continue;
    }
    if (fields.length === 1 && fields[0] === '') continue;
    if (fields.length !== csvHeader.length) throw new Error(`Formato CSV non valido alla riga ${number}.`);
    const amount = /^([0-9]{1,9})(?:[,.]([0-9]{1,2}))?$/.exec(fields[3]);
    const price = amount ? Number(amount[1]) * 100 + Number((amount[2] || '').padEnd(2, '0')) : 0;
    if (!price) throw new Error(`Prezzo unitario non valido alla riga ${number}.`);
    validateRow(rows, seen, number, fields, price);
  }
  if (!rows.length) throw new Error('Il CSV non contiene voci del prezzario.');
  return rows;
}

// Read only the local deflate records of the fingerprinted official archive.
// General XLSX files and ZIP formats are outside this loader's scope.
function worksheetXml(bytes: Uint8Array) {
  const zip = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const wanted = new Set(['xl/workbook.xml', 'xl/sharedStrings.xml', 'xl/worksheets/sheet1.xml']);
  const documents = new Map<string, string>();
  let expanded = 0;
  for (let offset = 0; offset + 30 <= zip.length && zip.readUInt32LE(offset) === zipHeader;) {
    const flags = zip.readUInt16LE(offset + 6);
    const compression = zip.readUInt16LE(offset + 8);
    const length = zip.readUInt32LE(offset + 18);
    const expandedLength = zip.readUInt32LE(offset + 22);
    const nameLength = zip.readUInt16LE(offset + 26);
    const extraLength = zip.readUInt16LE(offset + 28);
    const name = zip.toString('utf8', offset + 30, offset + 30 + nameLength);
    const content = offset + 30 + nameLength + extraLength;
    offset = content + length;
    expanded += expandedLength;
    if (offset > zip.length || flags !== 0 || compression !== 8 || expanded > maxXmlBytes) {
      throw new Error('Struttura del foglio Marche 2026 non valida.');
    }
    if (!wanted.has(name)) continue;
    const xml = inflateRawSync(zip.subarray(content, offset), { maxOutputLength: expandedLength });
    if (xml.length !== expandedLength || documents.has(name)) throw new Error('Struttura del foglio Marche 2026 non valida.');
    documents.set(name, xml.toString('utf8'));
  }
  const workbook = documents.get('xl/workbook.xml');
  const letters = documents.get('xl/sharedStrings.xml');
  const worksheet = documents.get('xl/worksheets/sheet1.xml');
  if (!workbook || !letters || !worksheet || !/<sheet\b[^<>]*\bname="Allegato2026"/.test(workbook)) {
    throw new Error('Il file deve contenere il foglio Allegato2026.');
  }
  return { letters, worksheet };
}

const xmlEntities: Record<string, string> = { amp: '&', lt: '<', gt: '>', apos: "'", quot: '"' };

function decodeXml(text: string) {
  return text.replace(/&(amp|lt|gt|apos|quot|#\d+|#x[0-9a-f]+);/gi, (_match, entity: string) => {
    if (entity.startsWith('#x')) return String.fromCodePoint(Number.parseInt(entity.slice(2), 16));
    if (entity.startsWith('#')) return String.fromCodePoint(Number(entity.slice(1)));
    return xmlEntities[entity];
  });
}

function sharedString(xml: string) {
  return Array.from(xml.matchAll(/<t(?:\s[^>]*)?>(.*?)<\/t>/gs), match => decodeXml(match[1])).join('');
}

function cellText(attributes: string, body: string, strings: string[]) {
  const type = /(?:^|\s)t="([^"]+)"/.exec(attributes)?.[1];
  if (type === 'inlineStr') return sharedString(body);
  const value = /<v>(.*?)<\/v>/s.exec(body)?.[1] ?? '';
  if (type !== 's') return decodeXml(value);
  if (!/^\d+$/.test(value) || Number(value) >= strings.length) throw new Error('Riferimento a una cella di testo non valido.');
  return strings[Number(value)];
}

function workbookRow(xml: string, strings: string[]) {
  const positions = 'ABCD';
  const fields = ['', '', '', ''];
  for (const [, attributes, body] of xml.matchAll(/<c\b([^<>]*?)(?:\/>|>(.*?)<\/c>)/gs)) {
    const letter = /(?:^|\s)r="([A-D])\d+"/.exec(attributes)?.[1];
    if (!letter) continue;
    fields[positions.indexOf(letter)] = cellText(attributes, body || '', strings).replace(/_x000D_/g, '\n').trim();
  }
  return fields;
}

export function parseMarcheCatalogWorkbook(bytes: Uint8Array): RegionalCatalogImportRow[] {
  checkFileSize(bytes);
  if (catalogSha256(bytes) !== marcheCatalogSha256) throw new Error('Il checksum non corrisponde al file ufficiale Marche 2026 verificato.');
  const { letters, worksheet } = worksheetXml(bytes);
  const strings = Array.from(letters.matchAll(/<si(?:\s[^>]*)?>(.*?)<\/si>/gs), match => sharedString(match[1]));
  const rows: RegionalCatalogImportRow[] = [];
  const seen = new Set<string>();
  const headings = ['tariffa', 'descrizione', 'unitàdimisura', 'prezzounitario'];
  for (const [, rawNumber, xml] of worksheet.matchAll(/<row\s+r="(\d+)"[^<>]*>(.*?)<\/row>/gs)) {
    const number = Number(rawNumber);
    const fields = workbookRow(xml, strings);
    if (number === 1) {
      if (fields.some((value, index) => !value.toLowerCase().replace(/[^a-zàèéìòù]/g, '').includes(headings[index]))) {
        throw new Error('Le intestazioni del foglio sono diverse da quelle del prezzario Marche 2026.');
      }
      continue;
    }
    if (!fields[2] || !fields[3]) continue;
    const amount = Number(fields[3]);
    if (Number.isFinite(amount) && amount <= 0) continue;
    const price = Math.round(amount * 100);
    // Exact cent amounts in this workbook can contain a small Excel binary rounding tail.
    if (!Number.isSafeInteger(price) || price <= 0 || price > 99_999_999_999 || Math.abs(amount - price / 100) > 0.000_001) {
      throw new Error(`Prezzo unitario non valido alla riga ${number}.`);
    }
    validateRow(rows, seen, number, fields, price);
  }
  if (!rows.length) throw new Error('Nessuna voce di catalogo importabile.');
  return rows;
}
