import { z } from 'zod';
import { restoreCounts, type BackupInspection, type RestoreSubmission } from './backup-restore.ts';

const uuid = z.uuid().toLowerCase();
const source = z.enum(['intake', 'estimate-pdf', 'estimate-quote', 'operation']);
const text = (length: number) => z.string().max(2 * length)
  .refine(value => !value.includes('\0') && Array.from(value).length <= length);
const sourceReference = {
  source,
  source_id: uuid,
  checksum: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
  extractor_version: text(80).nullable(),
};

const metadata = z.object({
  ...sourceReference,
  title: text(250).nullable(),
  description: text(2000).nullable(),
  author: text(160).nullable(),
  notes: text(2000).nullable(),
  tags: z.array(text(60)).max(20),
  extracted: z.record(z.string(), z.json()).nullable()
    .refine(value => new TextEncoder().encode(JSON.stringify(value)).length <= 262_144),
  search_excluded: z.boolean(),
  archived: z.boolean(),
});
const page = z.object({
  ...sourceReference,
  page_number: z.number().int().min(1).max(1000),
  native_text: text(24_000).nullable(),
  ocr_text: text(24_000).nullable(),
  truncated: z.boolean().default(false),
});
const link = z.object({
  ...sourceReference,
  target_type: z.enum(['client', 'site', 'intervention', 'operation']),
  target_id: uuid,
});
const prefix = {
  type: z.literal('documents'),
  operation: z.enum(['preview', 'restore']),
  source_org: uuid,
};
const batchRows = 100;
const batchBytes = 512 * 1024;
const submission = z.discriminatedUnion('dataset', [
  z.strictObject({ ...prefix, dataset: z.literal('document_registry'), rows: z.array(metadata).max(batchRows) }),
  z.strictObject({ ...prefix, dataset: z.literal('document_content'), rows: z.array(page).max(batchRows) }),
  z.strictObject({ ...prefix, dataset: z.literal('document_links'), rows: z.array(link).max(batchRows) }),
]);
export const documentRestoreResultSchema = z.object({
  document_registry: restoreCounts.optional(),
  document_content: restoreCounts.optional(),
  document_links: restoreCounts.optional(),
});
export type DocumentRestoreResult = Partial<Record<z.infer<typeof submission>['dataset'], z.infer<typeof restoreCounts>>>;

export function parseDocumentRestoreSubmission(raw: unknown) {
  const parsed = submission.safeParse(raw);
  if (!parsed.success) throw new Error('Dati documentali del backup non validi.');
  return parsed.data;
}

export function isDocumentRestoreSubmission(raw: unknown): raw is { type: 'documents' } {
  return typeof raw === 'object' && raw !== null && 'type' in raw && raw.type === 'documents';
}

type InputRow = Record<string, unknown>;
export function* buildDocumentRestoreBatches(inspection: BackupInspection, operation: RestoreSubmission['operation']) {
  const { datasets, manifest } = inspection;
  const documentRows = datasets.document_registry ?? [];
  const parentById = new Map<string, z.infer<typeof metadata>>();
  for (const row of documentRows) {
    const id = uuid.parse(row.id);
    if (parentById.has(id)) throw new Error('Il backup contiene documenti duplicati.');
    parentById.set(id, metadata.parse(row));
  }
  const encoder = new TextEncoder();

  function* responses(dataset: 'document_registry' | 'document_content' | 'document_links', rows: Iterable<InputRow>) {
    const base = { type: 'documents', source_org: manifest.organization.id, operation, dataset };
    const schema = dataset === 'document_registry' ? metadata : dataset === 'document_content' ? page : link;
    let batch: InputRow[] = [];
    let bytes = 0;
    for (const row of rows) {
      const clean = schema.parse(row);
      const length = encoder.encode(JSON.stringify(clean)).length + 1;
      if (batch.length && (bytes + length > batchBytes || batch.length >= batchRows)) {
        yield JSON.stringify({ ...base, rows: batch });
        batch = [];
        bytes = 0;
      }
      batch.push(clean);
      bytes += length;
    }
    if (batch.length) yield JSON.stringify({ ...base, rows: batch });
  }

  function* withSource(dataset: 'document_content' | 'document_links') {
    for (const row of datasets[dataset] ?? []) {
      const parent = parentById.get(uuid.parse(row.document_id));
      if (!parent) throw new Error('Il backup contiene dati privi del documento di origine.');
      const { source, source_id, checksum, extractor_version } = parent;
      yield { ...row, source, source_id, checksum, extractor_version };
    }
  }
  yield* responses('document_registry', parentById.values());
  yield* responses('document_content', withSource('document_content'));
  yield* responses('document_links', withSource('document_links'));
}
