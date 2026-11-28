import { documentByteRange, documentContentDisposition } from './document-share.ts';

export const backupChunkBytes = 4 * 1024 * 1024;

// Byte-aligned parts allow HTTP Range requests to resume the download without recreating the ZIP.
export async function* backupChunks(source: ReadableStream<Uint8Array>, signal: AbortSignal, size = backupChunkBytes) {
  const reader = source.getReader();
  const cancel = () => { void reader.cancel(signal.reason).catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  let part = new Uint8Array(size);
  let position = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      for (let offset = 0; offset < value.length;) {
        const length = Math.min(value.length - offset, part.length - position);
        part.set(value.subarray(offset, offset + length), position);
        offset += length;
        position += length;
        if (position === size) {
          yield part;
          part = new Uint8Array(size);
          position = 0;
        }
      }
    }
    if (position) yield part.subarray(0, position);
  } finally {
    signal.removeEventListener('abort', cancel);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

const backupDownloadHeaders = {
  'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
};

export function backupDownloadResponse(request: Request, fileName: string, size: number, readPart: (index: number) => Promise<Blob>) {
  const range = documentByteRange(request.headers.get('range'), size);
  if (range === null) return new Response(null, { status: 416, headers: { ...backupDownloadHeaders, 'Content-Range': 'bytes */' + size } });
  const first = range?.start ?? 0;
  const end = range?.end ?? size - 1;
  let index = Math.floor(first / backupChunkBytes);
  const last = Math.floor(end / backupChunkBytes);
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      request.signal.throwIfAborted();
      if (index > last) { controller.close(); return; }
      // Parts are capped at 4 MiB. A slow native download never holds the full ZIP in RAM.
      const part = index++;
      const data = await readPart(part);
      const expected = Math.min(backupChunkBytes, size - part * backupChunkBytes);
      if (data.size !== expected) throw new Error('Parte del backup incompleta.');
      const startByte = Math.max(0, first - part * backupChunkBytes);
      const endByte = Math.min(expected, end + 1 - part * backupChunkBytes);
      controller.enqueue(new Uint8Array(await data.slice(startByte, endByte).arrayBuffer()));
    },
  }, { highWaterMark: 0 });
  const headers = new Headers({ ...backupDownloadHeaders, 'Content-Type': 'application/zip',
    'Content-Disposition': documentContentDisposition(fileName, true), 'Accept-Ranges': 'bytes',
    'Content-Length': String(end - first + 1) });
  if (range) headers.set('Content-Range', `bytes ${first}-${end}/${size}`);
  return new Response(request.method === 'HEAD' ? null : stream, { status: range ? 206 : 200, headers });
}
