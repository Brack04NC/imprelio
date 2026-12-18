const maxZipBytes = 2 * 1024 ** 3;
const maxCentralBytes = 8 * 1024 ** 2;
const maxEntries = 20_000;
const utf8 = new TextDecoder('utf-8', { fatal: true });
const endOfDirectory = 0x06054b50;
const centralFile = 0x02014b50;
const localFile = 0x04034b50;

const allowedPath = /^(?:(?:dati|impostazioni|manifesto)\.json|allegati\/(?:intake|estimate-pdf)\/[0-9a-f-]{36}\.(?:pdf|jpg|png|webp|docx|xlsx|csv|txt|xml))$/i;
const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value;
});

function invalid(): never {
  throw new Error('Lo ZIP è danneggiato o usa un formato diverso dal backup di Imprelio.');
}

function pathName(bytes: BufferSource) {
  try { return utf8.decode(bytes); }
  catch { return invalid(); }
}

async function view(file: Blob, offset: number, bytes: number) {
  if (offset < 0 || bytes < 0 || offset + bytes > file.size) invalid();
  return new DataView(await file.slice(offset, offset + bytes).arrayBuffer());
}

async function directory(file: Blob) {
  const tailOffset = Math.max(0, file.size - (22 + 65535));
  const tail = await view(file, tailOffset, file.size - tailOffset);
  // The ZIP comment may contain the same marker. Verify its declared length too.
  for (let entry = tail.byteLength - 22; entry >= 0; entry--) {
    if (tail.getUint32(entry, true) !== endOfDirectory || entry + 22 + tail.getUint16(entry + 20, true) !== tail.byteLength) continue;
    const disk = tail.getUint16(entry + 4, true) | tail.getUint16(entry + 6, true);
    const entries = tail.getUint16(entry + 10, true);
    const bytes = tail.getUint32(entry + 12, true);
    const offset = tail.getUint32(entry + 16, true);
    if (disk || entries !== tail.getUint16(entry + 8, true) || entries < 3 || entries > maxEntries
      || bytes > maxCentralBytes || offset + bytes !== tailOffset + entry) invalid();
    return { entries, offset, central: await view(file, offset, bytes) };
  }
  return invalid();
}

export type BackupZipEntry = { size: number; read: (maxBytes: number) => Promise<Blob>; verify: (maxBytes: number, signal?: AbortSignal) => Promise<boolean> };

export async function readBackupZip(file: Blob): Promise<Map<string, BackupZipEntry>> {
  if (file.size > maxZipBytes) throw new Error('Seleziona un backup di dimensione inferiore a 2 GB.');
  const { entries, offset: centralOffset, central } = await directory(file);
  const result = new Map<string, BackupZipEntry>();
  const locations: { localOffset: number; minimumEnd: number; maxEnd: number }[] = [];
  let position = 0;
  for (let index = 0; index < entries; index++) {
    if (position + 46 > central.byteLength || central.getUint32(position, true) !== centralFile) invalid();
    const flags = central.getUint16(position + 8, true);
    const method = central.getUint16(position + 10, true);
    const expectedCrc = central.getUint32(position + 16, true);
    const size = central.getUint32(position + 24, true);
    const nameSize = central.getUint16(position + 28, true);
    const extraSize = central.getUint16(position + 30, true);
    const commentSize = central.getUint16(position + 32, true);
    const localOffset = central.getUint32(position + 42, true);
    const next = position + 46 + nameSize + extraSize + commentSize;
    if (flags & ~0x808 || method !== 0 || central.getUint32(position + 20, true) !== size
      || central.getUint16(position + 34, true) !== 0 || next > central.byteLength || localOffset + 30 > centralOffset) invalid();
    const name = pathName(new Uint8Array(central.buffer, position + 46, nameSize));
    if (!allowedPath.test(name) || result.has(name)) invalid();
    position = next;
    const location = { localOffset, minimumEnd: localOffset + 30 + nameSize + size, maxEnd: centralOffset };
    locations.push(location);

    async function read(maxBytes: number) {
      if (size > maxBytes) throw new Error('Il contenuto supera la dimensione prevista dal backup.');
      const local = await view(file, localOffset, 30);
      if (local.getUint32(0, true) !== localFile || local.getUint16(6, true) !== flags
        || local.getUint16(8, true) !== method || local.getUint16(26, true) !== nameSize) invalid();
      const nameView = await view(file, localOffset + 30, nameSize);
      const dataOffset = localOffset + 30 + nameSize + local.getUint16(28, true);
      if (pathName(nameView) !== name || dataOffset + size > location.maxEnd) invalid();
      return file.slice(dataOffset, dataOffset + size);
    }

    async function verify(maxBytes: number, signal?: AbortSignal) {
      const block = await read(maxBytes);
      const reader = block.stream().getReader();
      let checksum = 0xffffffff;
      try {
        for (;;) {
          signal?.throwIfAborted();
          const part = await reader.read();
          if (part.done) break;
          for (const byte of part.value) checksum = (checksum >>> 8) ^ crcTable[(checksum ^ byte) & 0xff];
        }
      } finally { await reader.cancel(); }
      return ((checksum ^ 0xffffffff) >>> 0) === expectedCrc;
    }
    result.set(name, { size, read, verify });
  }
  if (position !== central.byteLength) invalid();
  locations.sort((a, b) => a.localOffset - b.localOffset);
  for (const [index, location] of locations.entries()) {
    location.maxEnd = locations[index + 1]?.localOffset ?? centralOffset;
    if (location.minimumEnd > location.maxEnd) invalid();
  }
  return result;
}
