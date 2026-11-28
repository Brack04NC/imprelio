import { z } from 'zod';
import { documentMaxBytes, documentMimeSchema } from './document-intake.ts';
import { documentShareSource } from './document-share.ts';
import { romeDate, type Identity } from './domain.ts';

export const backupOriginalSchema = z.object({
  id: z.uuid(),
  source: documentShareSource,
  file_name: z.string().min(1).max(250),
  mime_type: documentMimeSchema,
  size_bytes: z.number().int().min(1).max(documentMaxBytes),
  site_id: z.uuid().nullable(),
});
export type BackupOriginal = z.infer<typeof backupOriginalSchema>;

export const backupSnapshotSchema = z.object({
  datasets: z.record(z.string(), z.array(z.record(z.string(), z.unknown()))),
  originals: z.array(backupOriginalSchema),
  unavailable: z.array(z.object({ dataset: z.string(), fields: z.array(z.string()).optional() })),
});
export type BackupSnapshot = z.infer<typeof backupSnapshotSchema>;

const extensions = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' } as const;

export function backupOriginalPath(file: BackupOriginal) {
  return `allegati/${file.source}/${file.id}.${extensions[file.mime_type]}`;
}

export function backupFileName(name: string, now: Date) {
  const company = name.normalize('NFKD').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').slice(0, 60).toLowerCase();
  return `imprelio-backup-${company || 'azienda'}-${romeDate(now)}.zip`;
}

export const backupExclusions = [
  'Credenziali, account, inviti e permessi di accesso',
  'Link pubblici e chiavi di condivisione',
  'Contenuto e allegati delle schede nel cestino (sono presenti le etichette)',
  'Cronologia personale delle notifiche, cataloghi regionali comuni e dati esterni',
];

const jsonFile = (name: string, input: unknown) => ({ name, input: JSON.stringify(input, null, 2) });

type BackupFileInput = Blob | ReadableStream<Uint8Array>;
export type BackupContents = {
  data: AsyncIterable<string> | string;
  counts: Record<string, number>;
  originals: BackupOriginal[];
  unavailable: BackupSnapshot['unavailable'];
};

export async function streamWorkspaceBackup(identity: Identity, preferences: unknown, source: BackupContents, now: Date,
  readFile: (file: BackupOriginal) => Promise<BackupFileInput>, onProgress: (current: number, total: number) => void,
  signal: AbortSignal) {
  const settings = z.json().parse(preferences ?? {});
  const { makeZip } = await import('client-zip');
  const saved: (BackupOriginal & { path: string })[] = [];
  const missing: BackupOriginal[] = [];
  async function* contents() {
    signal.throwIfAborted();
    yield { name: 'dati.json', input: source.data };
    yield jsonFile('impostazioni.json', settings);
    for (const [index, file] of source.originals.entries()) {
      signal.throwIfAborted();
      onProgress(index + 1, source.originals.length);
      let input: BackupFileInput;
      try {
        input = await readFile(file);
        if (input instanceof Blob && (input.size !== file.size_bytes || input.type !== file.mime_type)) {
          throw new Error('Il file è incompleto.');
        }
      } catch { signal.throwIfAborted(); missing.push(file); continue; }
      const path = backupOriginalPath(file);
      saved.push({ ...file, path });
      yield { name: path, size: file.size_bytes, input };
    }
    signal.throwIfAborted();
    yield jsonFile('manifesto.json', {
      app: 'Imprelio', version: 1, exported_at: now.toISOString(),
      organization: { id: identity.org.id, name: identity.org.name },
      source: identity.demo ? 'demo' : 'supabase',
      datasets: source.counts, unavailable: source.unavailable,
      originals: saved, missing_originals: missing, exclusions: backupExclusions,
    });
  }
  return { stream: makeZip(contents()), missing };
}

export async function assembleBackup(identity: Identity, preferences: unknown, snapshot: BackupSnapshot, now: Date,
  readFile: (file: BackupOriginal) => Promise<Blob>, onProgress: (current: number, total: number) => void,
  signal: AbortSignal) {
  const data = JSON.stringify(snapshot.datasets, null, 2);
  const counts = Object.fromEntries(Object.entries(snapshot.datasets).map(([name, rows]) => [name, rows.length]));
  const zip = await streamWorkspaceBackup(identity, preferences, { ...snapshot, data, counts }, now, readFile, onProgress, signal);
  return { blob: await new Response(zip.stream).blob(), missing: zip.missing.length };
}
